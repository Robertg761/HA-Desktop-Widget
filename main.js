const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  screen: nativeElectronScreen,
  shell,
  protocol,
  globalShortcut,
  nativeImage,
  safeStorage,
  net,
  dialog,
  powerMonitor,
  session,
  nativeTheme,
  Notification: ElectronNotification,
  systemPreferences,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const nodeCrypto = require('crypto');
const { pathToFileURL, fileURLToPath } = require('url');

// The BUNDLED preload (see vite.preload.config.js), not the unbundled preload.js. Preload scripts
// are sandboxed, and a sandboxed preload cannot require a file from disk — so loading preload.js
// directly leaves the renderer with no window.electronAPI at all.
const PRELOAD_SCRIPT_PATH = path.join(__dirname, 'dist-preload', 'preload.cjs');
const log = require('electron-log');
const pkg = require('./package.json');
const {
  forgetInheritedAppImage,
  getLaunchAction,
  getToggleCommand,
  hasIsolatedProfile,
  isGnome,
  isHyprland,
  hyprlandBinding,
  APP_ID,
} = require('./src/linux-desktop.cjs');
// Started from inside another AppImage, such as a terminal packaged as one, this process inherits
// that app's APPIMAGE and APPDIR. Dropped before anything reads them, so the updater, a restart, the
// desktop-layer handoff and the launchers this app writes all act on this app and not that one.
const inheritedAppImage = forgetInheritedAppImage();
const IS_ISOLATED_PROFILE = hasIsolatedProfile();
let initialLaunchAction = process.env.HA_WIDGET_LAUNCH_VISIBILITY || getLaunchAction();
// Only the parsed launch command can request a raise. A desktop entry may
// supply --show alongside a URL that needs no window.
let initialLaunchRaise = false;
const { createOmarchyThemeWatcher } = require('./src/omarchy-theme.cjs');
const { applyPcCommand } = require('./src/pc-platform.cjs');
const { optionalCapabilities } = require('./src/companion-permissions.cjs');
const { createPcSensors } = require('./src/pc-system-metrics.cjs');
const { createMobileApp, createRegistrationStore } = require('./src/ha-mobile-app.cjs');
const { createPcPresenceMonitor } = require('./src/pc-presence.cjs');
const { createHyprlandBlurController } = require('./src/hyprland-blur.cjs');
const hyprlandBlur = createHyprlandBlurController();
const {
  cleanLineIconSvg,
  cleanOmarchyBarTile,
  getOmarchyBarActionRequest,
} = require('./src/omarchy-bar.cjs');
const {
  ensureAppImageCommandLink,
  ensureAppImageDesktopEntry,
  repairStaleAppImageLaunchers,
} = require('./src/linux-desktop-entry.cjs');
let omarchyThemeWatcher = null;
let trayHostWatch = null;
// No StatusNotifier host is running (stock GNOME), so the tray icon is not shown anywhere.
let trayHostMissing = false;
// The window was minimized into the window manager instead of hidden; see minimizeMainWindow().
let minimizedWithoutTrayHost = false;
// When the tray or bar click (or `--toggle`) meant to lower a raised desktop-layer widget takes
// focus first, the widget's blur has already lowered it by the time the toggle arrives. The
// toggle consumes that recent release instead of raising the widget straight back up.
const LAYER_BLUR_TOGGLE_GRACE_MS = 500;
// How long a freshly started desktop-layer widget waits for its first focus before raising anyway.
const LAYER_STARTUP_RAISE_FALLBACK_MS = 1500;
let layerBlurReleasedAt = null;
// Omarchy 4 bar plugin support; see src/omarchy-bar.cjs. Null unless the Omarchy shell exists.
let omarchyBarPublisher = null;
// The renderer's descriptions of the Quick Access tiles the bar shows, and their line icons.
const omarchyBarTiles = new Map();
const omarchyBarIcons = new Map();
// A bar click can start a fresh widget with `--entity-action` when the status file outlived a
// crashed one. That request waits here until the renderer has described the entity's tile.
let pendingOmarchyBarAction = null;
const {
  readHyprlandMonitors,
  chooseLayerMonitor,
  clampLayerPosition,
  readHyprlandCursor,
} = require('./src/layer-placement.cjs');
const { supportsLiveTrayValues } = require('./packages/widget-renderer/src/release-features.cjs');
const LIVE_TRAY_VALUES_ENABLED = supportsLiveTrayValues(pkg.version);

// ---------------------------------------------------------------------------
// Early startup: profile selection and the layer-shell handoff. Everything in
// this section runs before the heavyweight requires below on purpose — when the
// handoff decides this process should be replaced by the windowtolayer helper,
// the doomed parent should not pay for loading the whole application first.
// Only the small modules this section needs are required here.
// ---------------------------------------------------------------------------
const { configureMainLogging } = require('./src/main-logging.cjs');
const {
  SMOKE_TEST_PROFILE_PREFIX,
  removeSmokeTestProfile,
  writeSmokeTestResult,
} = require('./src/smoke-test-profile.cjs');
const { cloneProductionProfile } = require('./src/dev-profile-clone.cjs');
const {
  DEFAULT_WINDOW_SIZE,
  buildLayerShellSpawnPlan,
  createLayerShellRaiser,
  detectTilingLayerShellCompositor,
  watchHyprlandConfigReloads,
  getLayerShellControlSocketPath,
  getMainWindowMinimumSize,
  isLayerShellChild,
  materializeLayerShellHelper,
  readInitialLayerShellOutputName,
  readInitialLayerShellWindowSize,
  resolveLayerShellHelperPath,
  restoreLayerShellParentEnv,
  shouldRelaunchIntoLayerShell,
  waitForLayerShellHelperReady,
} = require('./src/layer-shell.cjs');
const { isWaylandSession } = require('./src/portal-global-shortcuts.cjs');

configureMainLogging(log, { isPackaged: app.isPackaged });

// Log the app starting up
log.info('App starting...');
if (inheritedAppImage) log.info(`Ignoring APPIMAGE inherited from ${inheritedAppImage}`);

const IS_DEV_MODE = process.argv.includes('--dev');
const IS_SMOKE_TEST_MODE = process.argv.includes('--smoke-test');
// `npm run dev` and the demos run beside the installed widget on a profile of their own. What they
// must not share with it is anything outside the profile, like the Omarchy bar's socket and status file.
const IS_SOURCE_DEV_RUN = IS_DEV_MODE && !app.isPackaged;
const IS_CLIMATE_DEMO_MODE =
  IS_DEV_MODE && !app.isPackaged && process.argv.includes('--demo-climate');
const IS_CLIMATE_DEMO_OVERLAY_MODE =
  IS_DEV_MODE &&
  !app.isPackaged &&
  !IS_CLIMATE_DEMO_MODE &&
  process.argv.includes('--demo-climate-overlay');
let smokeTestUserDataPath = '';
let smokeTestTempRootPath = '';

// The demo gets a fresh temporary Electron profile, so it cannot read or write
// a user's Home Assistant token, favorites, pins, or other production settings.
if (IS_CLIMATE_DEMO_MODE) {
  const demoUserDataPath = fs.mkdtempSync(
    path.join(app.getPath('temp'), 'ha-desktop-widget-climate-demo-')
  );
  app.setPath('userData', demoUserDataPath);
  log.info(`Starting isolated development climate demo: ${demoUserDataPath}`);
} else if (IS_SMOKE_TEST_MODE) {
  smokeTestTempRootPath = app.getPath('temp');
  smokeTestUserDataPath = fs.mkdtempSync(
    path.join(smokeTestTempRootPath, SMOKE_TEST_PROFILE_PREFIX)
  );
  app.setPath('userData', smokeTestUserDataPath);
  log.info(`Starting isolated packaged-runtime smoke test: ${smokeTestUserDataPath}`);
} else if (IS_DEV_MODE && !app.isPackaged) {
  // The single-instance lock lives in the profile, so a dev run sharing the installed
  // widget's profile would just hand off to it and exit. A persistent sibling profile
  // lets `npm run dev` start alongside the real widget. Until it has a server registry of its own, refresh
  // the clone on launch so development sees the current dashboard, HA-owned profile assignment,
  // desktop identity, and encrypted OAuth credential. Writes after startup remain in
  // the sibling profile and cannot modify production settings.
  const productionUserDataPath = app.getPath('userData');
  const devUserDataPath = `${productionUserDataPath}-dev`;
  const cloneResult = cloneProductionProfile({
    productionUserDataPath,
    developmentUserDataPath: devUserDataPath,
    log,
  });
  app.setPath('userData', devUserDataPath);
  log.info(
    `Development run using isolated production clone: ${devUserDataPath} ` +
      `(copied: ${cloneResult.copied.join(', ') || 'none'})`
  );
}

// Set cache paths before app is ready to avoid access issues
const userDataPath = app.getPath('userData');
app.setPath('userData', userDataPath);
// Keep Electron's single-instance lock at the app root. Chromium storage (including
// renderer history), the config and all sign-in material follow the selected server.
const { openServerRegistry } = require('./src/server-registry.cjs');
const serverRegistry = openServerRegistry(userDataPath);
const serverDirectory = serverRegistry.activeDirectory;
app.setPath('sessionData', path.join(serverDirectory, 'session'));

// On a tiling Wayland compositor (Hyprland, Sway, niri) every floating toplevel renders
// above every tiled window, so the widget acts as a permanent overlay no window can cover
// (issue #79). Real desktop-widget stacking needs the window to be a wlr-layer-shell
// surface on the bottom layer, which Electron cannot create; the bundled windowtolayer
// helper (vendor/windowtolayer) does it by proxying the app's Wayland connections. The
// helper must wrap the whole process, so this instance spawns it around a copy of itself
// and exits. Must run after the user data path is settled (the saved window size seeds
// the surface) and before the single-instance lock: a parent that took the lock first
// would make its own child lose it and quit.
const isLayerShellChildProcess = isLayerShellChild();
// The helper's control socket path is derived from WAYLAND_DISPLAY, which
// restoreLayerShellParentEnv() rewrites at whenReady — capture it now.
const layerShellControlSocketPath = getLayerShellControlSocketPath();
// Where the helper saves the widget's margins when it is dragged; deleted by
// the tray "Reset Position" to return to the configured default placement.
const layerShellPositionFilePath = path.join(userDataPath, 'layer-shell-position');
function spawnLayerShellHelper() {
  const resolvedHelperPath = resolveLayerShellHelperPath({
    isPackaged: app.isPackaged,
    appDir: __dirname,
  });
  if (!resolvedHelperPath) return false;
  // Inside an AppImage the resolved helper lives in the runtime's FUSE mount, which
  // dies with this process; the helper must run from a copy in the profile instead.
  const helperPath = materializeLayerShellHelper(resolvedHelperPath, {
    targetDir: path.join(userDataPath, 'helpers'),
    onError: (error) =>
      log.warn('Could not copy the layer-shell helper out of the AppImage:', error.message),
  });
  const nextDirectory = serverRegistry.selectedDirectory();
  const preferredOutput = readInitialLayerShellOutputName(nextDirectory);
  const startupMonitor = isHyprland()
    ? chooseLayerMonitor(
        readHyprlandMonitors(),
        process.env.HA_WIDGET_LAYER_SHELL_OUTPUT || preferredOutput
      )
    : null;
  const plan = buildLayerShellSpawnPlan({
    helperPath,
    windowSize: readInitialLayerShellWindowSize(nextDirectory),
    outputName: preferredOutput,
    resolvedOutputName: startupMonitor?.name,
    positionFilePath: layerShellPositionFilePath,
    onInvalidOverride: (name, raw, fallback) =>
      log.warn(`Ignoring invalid ${name}=${JSON.stringify(raw)}; using "${fallback}"`),
  });
  if (startupMonitor) plan.env.HA_WIDGET_LAYER_ACTUAL_OUTPUT = startupMonitor.name;
  // The helper's stderr is the only diagnostic when it cannot bind its socket or
  // reach the compositor, so keep it out of the void. Rotate once past ~1MB so a
  // failure that repeats on every start cannot grow the file without bound.
  const helperLogPath = path.join(userDataPath, 'layer-shell-helper.log');
  try {
    if (fs.statSync(helperLogPath).size > 1024 * 1024) {
      fs.renameSync(helperLogPath, `${helperLogPath}.old`);
    }
  } catch {
    /* no log file yet, or rotation failed: append to whatever is there */
  }
  let helperStdio = 'ignore';
  let helperLogFd = null;
  try {
    helperLogFd = fs.openSync(helperLogPath, 'a');
    helperStdio = ['ignore', helperLogFd, helperLogFd];
  } catch {
    /* no log file, keep stdio ignored */
  }
  try {
    const helper = require('child_process').spawn(plan.command, plan.args, {
      env: plan.env,
      detached: true,
      stdio: helperStdio,
    });
    helper.on('error', (error) => {
      log.warn('Layer-shell helper failed after spawn:', error.message);
    });
    // A successful handoff exits this process in the same tick as returning, so wait
    // here — synchronously — until the helper writes its pid-stamped ready marker
    // (bound, listening, child spawned). The helper preflights the upstream display
    // (reachable, advertises wlr-layer-shell) before binding and exits nonzero when
    // it cannot serve, so a failure here means "keep running as a normal window",
    // never "exit into nothing".
    if (!waitForLayerShellHelperReady(helper, plan.readyPath)) {
      log.warn(`Layer-shell helper did not become ready (see ${helperLogPath}); not handing off`);
      try {
        helper.kill();
      } catch {
        /* already dead */
      }
      return false;
    }
    helper.unref();
    return true;
  } catch (error) {
    log.warn('Failed to launch the layer-shell helper:', error.message);
    return false;
  } finally {
    if (helperLogFd !== null) {
      try {
        fs.closeSync(helperLogFd);
      } catch {
        /* already closed with the spawn */
      }
    }
  }
}
const layerShellCompositor = detectTilingLayerShellCompositor();
if (
  shouldRelaunchIntoLayerShell({
    waylandSession: isWaylandSession(),
    detectedCompositor: layerShellCompositor,
  })
) {
  const compositor = layerShellCompositor || 'compositor forced by env override';
  // If another instance already owns the single-instance lock, don't pay for a
  // helper spawn whose child will just lose that lock and quit: probe the lock
  // now, wake the running instance, and stop. On a successful probe release it
  // again immediately — the child spawned through the helper must be the one to
  // take it (see the comment above spawnLayerShellHelper).
  if (!app.requestSingleInstanceLock()) {
    log.info('Another instance is already running; skipping the layer-shell handoff');
    app.exit(0);
  }
  app.releaseSingleInstanceLock();
  if (spawnLayerShellHelper()) {
    log.info(
      `Tiling Wayland compositor (${compositor}); relaunching as a bottom-layer surface through the windowtolayer helper`
    );
    // A hard exit, deliberately: nothing is initialized yet, and this process must be
    // gone before the child reaches the single-instance lock below.
    process.exit(0);
  }
  log.warn(
    `Tiling Wayland compositor (${compositor}) but the windowtolayer helper is unavailable; continuing as a normal window, which will render above tiled windows`
  );
}
// --------------------------- end early startup -----------------------------

const { createLocalizationService, detectSystemLocale } = require('./src/i18n-main.cjs');
const { createLocalePackRefresher } = require('./src/locale-pack-refresh.cjs');
const { toStoredPages } = require('./src/page-names.cjs');
const { createUsagePinger, isUsagePingDisabledByEnv } = require('./src/usage-ping.cjs');
const {
  normalizeEntityId,
  getDesktopPinBaseBounds,
  getDesktopPinDomain,
  normalizeDesktopPinContentMinBounds,
  normalizeDesktopPinScale,
  clampDesktopPinBounds: clampDesktopPinBoundsWithWorkArea,
  findFreeDesktopPinOrigin,
  findDesktopPinOriginBeside,
  getDesktopPinWindowBounds: getDesktopPinWindowBoundsInWorkArea,
} = require('./src/desktop-pin-bounds.js');
const {
  resolveDesktopPinProfile,
  sanitizeDesktopPinSupportInfo,
} = require('./src/desktop-pin-support.cjs');
const {
  isStripId,
  normalizeStrips,
  stripSnapshot,
  stripSize,
  editStrip,
  MAX_TILES,
  stripMembers,
} = require('./src/desktop-strips.cjs');
const { describeEntity } = require('./src/entity-actions.cjs');
const { snapDesktopPinPosition } = require('./src/desktop-pin-snap.cjs');
const {
  getTrayIconSizeForPlatform,
  normalizeTrayEntitiesConfig,
  sanitizeTrayEntityIconPayload,
} = require('./src/tray-entities.cjs');
const { loadTrayIcon } = require('./src/tray-icon.cjs');
const {
  createDesktopPinConnectionState,
  createDesktopPinRendererConfig,
  normalizeDesktopPinActionRequest,
  normalizeHaUnitSystem,
} = require('./src/desktop-pin-ipc.cjs');
const { createLoginItem } = require('./src/login-item.cjs');
const { createTrayQuickActions } = require('./src/tray-quick-actions.cjs');
const { isAllowedHlsProxyPath, normalizeEntityIdForObjectKey } = require('./src/main-security.cjs');
const {
  createElectronNetBinaryFetcher,
  createPinnedDnsBinaryFetcher,
  createHaProtocolHandler,
} = require('./src/ha-protocol.cjs');
const {
  getFallbackHomeAssistantUrl,
  getHomeAssistantUrls,
  resolveActiveHomeAssistantUrl,
} = require('./src/ha-endpoints.cjs');
const {
  buildDesktopPinContextMenuTemplate,
  buildHomeAssistantEntityUrl,
} = require('./src/ha-deep-links.cjs');
const {
  LINUX_PASSWORD_STORE_ENV_OVERRIDE,
  NATIVE_WAYLAND_ENV_OVERRIDE,
  getAppIconPath,
  getMainWindowVisualOptions,
  getRelaunchOptions,
  mergeChromiumFeatureList,
  resolveLinuxPasswordStoreBackend,
  resolveNativeThemeSource,
  shouldForceX11OzonePlatform,
  hasGlobalShortcutFallback,
  shouldUseCompositorOwnedPlacement,
  shouldUsePortalGlobalShortcuts,
  shouldUseTransparentWindow,
  supportsAutoUpdater,
  isSoftwareRendering,
} = require('./src/platform.cjs');
const { createRendererRecovery } = require('./src/renderer-crash-recovery.cjs');
const { createStillRunningNotice } = require('./src/still-running-notice.cjs');
const { createApplicationsFolderOffer } = require('./src/applications-folder-offer.cjs');
const { supportsNativeGlass } = require('./src/window-glass.cjs');
const {
  boundsVisibleOnAnyWorkArea,
  centerPositionInWorkArea,
  clampPositionToWorkAreas,
} = require('./src/window-placement.cjs');
const {
  createDisplayIdentityScreen,
  findPreferredWindowDisplay,
  getWindowDisplayState,
  resolveWindowDisplayPosition,
  prepareWindowDisplayChoice,
  rememberWindowDisplayPosition,
} = require('./src/window-display.cjs');
const { loadWindowsDisplayIdentities } = require('./src/windows-display-identity.cjs');
const { loadMacOSDisplayIdentities } = require('./src/macos-display-identity.cjs');
const loadPlatformDisplayIdentities =
  process.platform === 'darwin' ? loadMacOSDisplayIdentities : loadWindowsDisplayIdentities;
let displayIdentities = {};
let displayIdentityRevision = 0;
let displayIdentityRead = null;
const electronScreen =
  process.platform === 'win32' || process.platform === 'darwin'
    ? createDisplayIdentityScreen(
        nativeElectronScreen,
        () => displayIdentities,
        ensureDisplayIdentities
      )
    : nativeElectronScreen;

function invalidateDisplayIdentities() {
  displayIdentityRevision += 1;
  displayIdentities = {};
}

async function refreshDisplayIdentities() {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  const revision = ++displayIdentityRevision;
  const read = loadPlatformDisplayIdentities()
    .then((identities) => {
      if (revision === displayIdentityRevision) displayIdentities = identities;
    })
    .catch((error) => {
      log.warn('Could not read persistent monitor identities:', error.message);
    })
    .finally(() => {
      if (displayIdentityRead === read) displayIdentityRead = null;
    });
  displayIdentityRead = read;
  return read;
}

async function ensureDisplayIdentities(id) {
  if ((process.platform !== 'win32' && process.platform !== 'darwin') || id === '') return;
  const ready = () => {
    const ids = id
      ? [id]
      : nativeElectronScreen
          .getAllDisplays()
          .filter((display) => display.id >= 0)
          .map((display) => String(display.id));
    return ids.every((key) => displayIdentities[key]);
  };
  // An event may invalidate an in-flight query. Await a fresh inventory rather
  // than downgrading a persistent preference to an ephemeral runtime ID.
  for (let attempt = 0; attempt < 2 && !ready(); attempt += 1) {
    await (displayIdentityRead || refreshDisplayIdentities());
  }
  if (!ready()) throw new Error('Could not load displays. Reopen Settings to try again.');
}

const { onWindowBoundsChanged } = require('./src/window-bounds-events.cjs');
const { attachEditHandlers, installApplicationMenu } = require('./src/application-menu.cjs');
const {
  createLinuxPopupHotkeyController,
  isLinuxPopupHotkeyPlatform,
} = require('./src/linux-popup-hotkey.cjs');
const { liveEntityHotkeys } = require('./src/entity-hotkeys.cjs');
const { isAccessibilityGranted } = require('./src/macos-accessibility.cjs');
const { createPopupWindowPresenter } = require('./src/popup-window-presenter.cjs');
const {
  createLayerPointerRelease,
  getHyprlandRequestSocket,
  readHyprlandCursorFromSocket,
} = require('./src/layer-pointer-release.cjs');
const { createWindowAutoHideController } = require('./src/window-auto-hide.cjs');
const { createMainWindowReveal } = require('./src/main-window-reveal.cjs');
const { installSystemShutdownHandlers } = require('./src/system-shutdown.cjs');
const { createKWinWindowRaiser } = require('./src/kwin-window-raise.cjs');
const { createPortalColorSchemeWatcher } = require('./src/portal-color-scheme.cjs');
const { installSessionPermissionPolicy } = require('./src/session-permissions.cjs');
const { turnOffSpellChecker } = require('./src/spell-checker.cjs');
const { createIpcRoutes } = require('./src/ipc-routes.cjs');
const {
  CONFIG_FILE_NAME,
  CONFIG_STORE_CLOSED,
  createConfigStore,
  replaceConfigContents,
} = require('./src/main-config-store.cjs');
const { replaceConfigEntityIdReferences } = require('./src/config-entity-references.cjs');
const settingsFields = require('./packages/widget-renderer/src/settings-fields.cjs');
const {
  createProfileSyncEngine,
  describeKnownProfileSyncFailure,
  isSecureProfileSyncStorageAvailable,
} = require('./src/profile-sync-engine.cjs');
const {
  HomeAssistantOAuthClient,
  normalizeHomeAssistantBaseUrl,
  checkHomeAssistantAddress,
  requestFormWithElectronNet,
} = require('./src/ha-oauth.cjs');
const {
  adoptUnprotectedToken,
  createUnprotectedSignIn,
  forgetUnprotectedToken,
  keepTokenUnprotected,
  keepsSignInWithoutKeyring,
  rememberUnprotectedSignIn,
  withdrawChoiceOffLinux,
} = require('./src/unprotected-sign-in.cjs');
const { CloudSyncClient, resolveCloudSyncServiceUrl } = require('./src/cloud-sync-client.cjs');

// package.json names the app "home-assistant-widget", and app.getName() is that, not what the
// person knows it as, so text names the app with this instead. app.getName() itself stays: it is
// more than a label. Before the app is ready Electron names the keyring entry that holds the key to
// every saved token after it (the libsecret "application", the KWallet folder, the macOS keychain
// item), and a rename there makes a new key and loses the tokens. After ready it still names each
// tray icon's StatusNotifierItem id ("home-assistant-widget_status_icon_1"), which the Omarchy bar,
// KDE and Waybar keep the user's pinned and hidden tray icons under. Linux notifications carry it
// as their app name too, which only some daemons print.
const APP_DISPLAY_NAME = 'HA Desktop Widget';

let autoUpdaterInstance = null;

function getAutoUpdater() {
  if (!autoUpdaterInstance) {
    ({ autoUpdater: autoUpdaterInstance } = require('electron-updater'));
  }
  return autoUpdaterInstance;
}

const DESKTOP_PIN_WINDOW_CORNER_RADIUS = 24;
const LOCALE_PACK_MANIFEST_URL =
  'https://raw.githubusercontent.com/Robertg761/HA-Desktop-Widget/main/locale-packs/manifest.json';
const EXTERNAL_LINK_PROTOCOLS = new Set(['http:', 'https:']);

function getLocalePackManifestSource() {
  if (!app.isPackaged) {
    return pathToFileURL(path.join(__dirname, 'locale-packs', 'manifest.json')).toString();
  }
  return LOCALE_PACK_MANIFEST_URL;
}

function isHttpOrHttpsUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return EXTERNAL_LINK_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

function routeExternalHttpLink(rawUrl) {
  if (!isHttpOrHttpsUrl(rawUrl)) return false;

  try {
    const parsed = new URL(rawUrl);
    shell.openExternal(parsed.toString()).catch((error) => {
      log.warn('Failed to open external link:', error?.message || error);
    });
    return true;
  } catch (error) {
    log.warn('Failed to route external link:', error?.message || error);
    return false;
  }
}

function isAllowedRendererNavigation(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'file:') return false;

    const targetPath = path.resolve(fileURLToPath(parsed));
    const indexPath = path.resolve(path.join(__dirname, 'index.html'));
    return targetPath === indexPath;
  } catch {
    return false;
  }
}

function hardenRendererNavigation(targetWindow) {
  const webContents = targetWindow?.webContents;
  if (!webContents) return;

  if (typeof webContents.setWindowOpenHandler === 'function') {
    webContents.setWindowOpenHandler(({ url }) => {
      routeExternalHttpLink(url);
      return { action: 'deny' };
    });
  }

  webContents.on('will-navigate', (event, url) => {
    if (isAllowedRendererNavigation(url)) return;

    if (event && typeof event.preventDefault === 'function') {
      event.preventDefault();
    }
    routeExternalHttpLink(url);
  });

  // Web Bluetooth bypasses the ordinary session permission request handler and has
  // its own chooser event. The widget has no Bluetooth feature, so cancel it.
  webContents.on('select-bluetooth-device', (event, _devices, callback) => {
    event?.preventDefault?.();
    callback('');
  });
}

// Renderer warnings never reached the log file, so camera, stream and websocket failures were
// invisible in user-supplied logs — the main process only ever saw its own side of the problem.
// Warnings and errors only, to keep the log readable.
function forwardRendererConsole(webContents, label = 'renderer') {
  if (!webContents || typeof webContents.on !== 'function') return;

  webContents.on('console-message', (...args) => {
    // Electron 37 replaced the (event, level, message) signature with a single details object.
    const usesDetailsObject = args[0] && typeof args[0] === 'object' && 'level' in args[0];
    const level = String((usesDetailsObject ? args[0].level : args[1]) ?? '').toLowerCase();
    const message = String((usesDetailsObject ? args[0].message : args[2]) ?? '').trim();
    if (!message) return;

    if (level === 'error' || level === '3') {
      log.error(`[${label}] ${message}`);
    } else if (level === 'warning' || level === 'warn' || level === '2') {
      log.warn(`[${label}] ${message}`);
    }
  });
}

const usesLinuxPopupHotkeyBackend = isLinuxPopupHotkeyPlatform(process.platform);
if (usesLinuxPopupHotkeyBackend) {
  // appendSwitch replaces an existing value, so keep features the launcher already enabled.
  app.commandLine.appendSwitch(
    'enable-features',
    mergeChromiumFeatureList(
      app.commandLine.getSwitchValue('enable-features'),
      'GlobalShortcutsPortal'
    )
  );
}

// Chromium only knows how to find the OS keyring on the desktops in its own table, and silently
// falls back to a plaintext store on everything else — wlroots compositors, XFCE, bare window
// managers. safeStorage then reports encryption as unavailable and the widget refuses to store
// a Home Assistant refresh token at all, so signing in failed on machines whose keyring was
// running the whole time. Must run before app.whenReady(): the backend is chosen on first use,
// long before safeStorage can be asked what it picked.
const linuxPasswordStoreBackend = resolveLinuxPasswordStoreBackend();
if (linuxPasswordStoreBackend) {
  app.commandLine.appendSwitch('password-store', linuxPasswordStoreBackend);
  log.info(
    `Desktop environment is not one Chromium maps to a keyring; selecting the "${linuxPasswordStoreBackend}" password store so credentials can be encrypted (set ${LINUX_PASSWORD_STORE_ENV_OVERRIDE} to override)`
  );
}

// Used to tell a GPU process that never started from one that died later in the session.
const processStartedAt = Date.now();

// Window managers match rules against this, so it must stay stable across releases and locales.
const MAIN_WINDOW_TITLE = 'HA Desktop Widget';

// Same contract for desktop pins, one title per entity so a rule can single out one pin.
// The format must never contain MAIN_WINDOW_TITLE: window rules can match on substrings,
// and a rule aimed at the widget must not catch every pin as well.
const getDesktopPinWindowTitle = (entityId) => `HA Pin: ${entityId}`;
const getAlertPopupWindowTitle = (popupId) => `HA Alert: ${popupId}`;

// Try to load uiohook-napi for platforms that support hold/release detection. Linux uses
// Electron's globalShortcut instead so a native hook failure cannot terminate the main process.
let uIOhook, UiohookKey;
let uiohookAvailable = false;
if (usesLinuxPopupHotkeyBackend) {
  log.info('Using Electron globalShortcut for Linux popup hotkeys');
} else {
  try {
    const module = require('uiohook-napi');
    uIOhook = module.uIOhook;
    UiohookKey = module.UiohookKey;
    uiohookAvailable = true;
    log.info('uiohook-napi loaded successfully');
  } catch (error) {
    log.warn(
      'uiohook-napi is not available on this platform. Popup hotkey feature will be disabled.',
      error.message
    );
  }
}

const externalControl = require('./src/external-control.cjs');
const externalDelivery = externalControl.createDelivery({
  enabled: () => config?.ui?.allowExternalActions === true,
  connected: () => latestHaConnectionState === 'connected',
  send: (command) => mainWindow.webContents.send('external-control', command),
  async confirm({ action, entityId }) {
    const server = config.homeAssistant?.url;
    showMainWindowFromTray();
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      buttons: [mainT('Cancel'), mainT('Confirm')],
      defaultId: 0,
      cancelId: 0,
      message: mainT('Allow external action {{action}} on {{entity}}?', {
        action,
        entity: entityId,
      }),
    });
    return response === 1 && config.homeAssistant?.url === server;
  },
});

function handleExternalCommand(command, startup = false) {
  if (!command) return;
  const { kind } = command;
  if (kind !== 'entity') {
    if (startup || !mainWindow) {
      initialLaunchAction = kind === 'hide' ? 'hide' : 'show';
      initialLaunchRaise = kind !== 'hide';
    } else if (kind === 'toggle' && isLayerShellChildProcess) {
      toggleRaisedLayerWidget();
    } else if (kind === 'hide' || (kind === 'toggle' && mainWindow.isVisible())) {
      hideMainWindowToTray();
    } else {
      showMainWindowFromTray();
    }
  }
  if (['page', 'right-now', 'search', 'entity'].includes(kind)) {
    externalDelivery.accept(command)?.catch(reportExternalFailure);
  }
}

function reportExternalFailure(error) {
  log.warn('External control failed:', error.message);
}

// One widget per user data directory. Without this a second launch raised a second tray icon and
// a second window writing the same config file, so the two instances fought over it and the loser's
// state won whichever happened to save last. The lock lives in the user data directory, and the
// climate demo and unpackaged dev runs redirect that above, so an isolated demo or a dev build
// still runs alongside the real widget.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (gotSingleInstanceLock) {
  const command = externalControl.parseArgv(process.argv);
  const barAction = command === undefined && getOmarchyBarActionRequest(process.argv);
  // A restart inherits argv. Never repeat the action that originally started us.
  if (!process.env.HA_WIDGET_LAUNCH_VISIBILITY) {
    handleExternalCommand(command, true);
    if (barAction) pendingOmarchyBarAction = { ...barAction, requestedAt: Date.now() };
  }
}
if (!gotSingleInstanceLock) {
  log.info('Another instance already owns this profile; handing the request to it and exiting');
  app.quit();
} else {
  // Launching the widget again is the user asking to see it, the same thing the tray click and the
  // popup hotkey do. This is also the only way back for a window hidden to the tray on a desktop
  // whose tray is missing or broken.
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleExternalCommand(externalControl.parseUrl(url));
  });
  app.on('second-instance', (_event, argv) => {
    const command = externalControl.parseArgv(argv);
    if (command !== undefined) return handleExternalCommand(command);
    const barAction = getOmarchyBarActionRequest(argv);
    if (barAction) {
      // Delivered at once when ready, or once startup has the connection and the entity's tile.
      pendingOmarchyBarAction = { ...barAction, requestedAt: Date.now() };
      deliverPendingOmarchyBarAction();
      return;
    }
    handleExternalCommand({ kind: getLaunchAction(argv) });
  });
}

// A Wayland compositor places windows itself and ignores where the widget asks to be, so a
// hidden-then-shown widget comes back wherever the compositor decides and native window opacity
// does nothing. XWayland restores the X11 behavior the widget is built on; see
// docs/linux-wayland-notes.md for the measurements. Must run before app.whenReady(), and after
// the user data path is settled so the climate demo's throwaway profile stays isolated.
// The marker is written once by the GPU-crash fallback, on a machine where XWayland cannot render.
const XWAYLAND_UNAVAILABLE_MARKER_PATH = path.join(userDataPath, 'xwayland-unavailable');

function hasXWaylandFailureMarker() {
  try {
    return fs.existsSync(XWAYLAND_UNAVAILABLE_MARKER_PATH);
  } catch {
    return false;
  }
}

const waylandSession = isWaylandSession();
const forcedX11Ozone = shouldForceX11OzonePlatform({
  waylandSession,
  previousAttemptFailed: hasXWaylandFailureMarker(),
});
if (forcedX11Ozone) {
  app.commandLine.appendSwitch('ozone-platform', 'x11');
  log.info(
    `Wayland session detected; running through XWayland so the widget keeps its position and opacity (set ${NATIVE_WAYLAND_ENV_OVERRIDE}=1 to use the native Wayland backend)`
  );
}

// The compositor only owns placement when we are really running on Wayland; under XWayland
// the widget can position itself again.
const usesCompositorOwnedPlacement = shouldUseCompositorOwnedPlacement({
  platform: process.platform,
  env: process.env,
  argv: process.argv,
  waylandSession,
  forcedX11Ozone,
});

// Hotkeys follow the session, not the rendering backend: the compositor owns global shortcuts
// on any Wayland session, and under the forced-XWayland default globalShortcut's XGrabKey
// grabs only fire while another X11 client has focus.
const usesPortalGlobalShortcuts = shouldUsePortalGlobalShortcuts({ waylandSession });

// Whether globalShortcut/XGrabKey can serve as a (partial) hotkey fallback when the
// portal is unavailable or declines to assign triggers — false only on native Wayland.
// Deliberately distinct from usesCompositorOwnedPlacement (window-placement policy).
const hasLegacyGlobalShortcutFallback = hasGlobalShortcutFallback({
  platform: process.platform,
  env: process.env,
  argv: process.argv,
  waylandSession,
  forcedX11Ozone,
});

let mainWindow;
let tray;
const trayEntityIcons = new Map();
const { createTrayEntityTicker } = require('./src/tray-entity-ticker.cjs');
const trayEntityTicker = createTrayEntityTicker((entityId) => {
  if (!mainWindow || mainWindow.isDestroyed() || !trayEntityIcons.has(entityId)) {
    trayEntityTicker.setActive(entityId, false);
    return;
  }
  mainWindow.webContents.send('tray-entities-refresh-needed', { entityId });
});
// The config, as the config store holds it: the store keeps one object for the whole run and
// edits it in place, so this name always reads the current config. It is only rebound by a load.
let config;
let isQuitting = false;
let autoUpdateDownloaded = false;
let windowStateSaveTimer = null;
let pendingWindowBounds = null;
let quitFinalizationStarted = false;
let quitFinalized = false;
let smokeTestTimeout = null;
let smokeTestFinished = false;
let smokeTestRendererLoaded = false;
let smokeTestRendererReady = false;
let smokeTestTrayReady = false;
const QUIT_FINALIZATION_TIMEOUT_MS = 15000;
// Inside logind's default 5 s shutdown delay, and far inside systemd's stop timeout.
const SYSTEM_SHUTDOWN_EXIT_DEADLINE_MS = 4000;
let systemShutdownRequested = false;
let lastConfigPersistenceWarningSignature = '';
let lastConfigPersistenceWarningAt = 0;
let configRecoveryNotice = null;
// True once this run's backup of config.json is settled: made, or skipped on purpose because the
// config is a fresh start whose defaults must not replace the last backup.
let configBackupSettledThisRun = false;
let preservedEncryptedTokenForRecovery = null;
const configStore = createConfigStore({
  filePath: path.join(serverDirectory, CONFIG_FILE_NAME),
  encode: (currentConfig) => encodeConfigForSave(currentConfig),
  log,
});
// Where the Home Assistant sign-in is kept on a Linux desktop with no keyring, once its user has
// chosen to stay signed in anyway (homeAssistant.keepSignInWithoutKeyring).
const unprotectedSignIn = createUnprotectedSignIn({ userDataPath: serverDirectory });
// A save that never reaches config.json leaves that file as it was before it too.
configStore.beforeWrite(restoreUnprotectedSignInIfUnwritten);
const runSerializedConfigMutation = (task) => configStore.serialize(task);
// Logs background work that failed, unless it was turned away by the quit: the store closes for a
// quit, and work it turns away then is expected.
const logBackgroundFailure = (context) => (error) => {
  if (error?.code === CONFIG_STORE_CLOSED || quitFinalizationStarted) return;
  log.warn(`${context} failed:`, error?.message || String(error));
};
const runBackgroundConfigMutation = (task, context = 'background config mutation') => {
  void runSerializedConfigMutation(task).catch(logBackgroundFailure(context));
};
const serializeConfigMutationHandler =
  (handler) =>
  (...args) => {
    if (quitFinalizationStarted) {
      return Promise.resolve({
        success: false,
        error: 'The application is shutting down; the change was not applied',
      });
    }
    return runSerializedConfigMutation(() => handler(...args));
  };
// Profile sync lives in its own engine; main.js gives it the config store and Electron's pieces,
// and tells it what the user and the config do.
const profileSyncEngine = createProfileSyncEngine({
  configStore,
  fs,
  app: { getPath: (name) => (name === 'userData' ? serverDirectory : app.getPath(name)) },
  process,
  safeStorage,
  getCloudSyncClient,
  dialog,
  suspendAutoHide: () => windowAutoHide.suspend(),
  t: mainT,
  tError: mainTError,
  log,
  sendStatus: (buildStatus) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('profile-sync-status', buildStatus());
  },
  rendererConfig: () => sanitizeConfigForRenderer(config),
  // What a pulled or restored profile is normalized with, besides the sync settings.
  normalizeConfig: (target) => {
    pruneConfig(target);
    ensureDateTimeFormatConfigDefaults(target);
    normalizeDesktopPinsConfig(target);
    normalizeTrayEntitiesConfigInPlace(target);
  },
  // A pull that cannot be written puts the token kept for recovery back as it was.
  snapshotMainState: () => {
    const encryptedToken = preservedEncryptedTokenForRecovery;
    return () => {
      preservedEncryptedTokenForRecovery = encryptedToken;
    };
  },
});
const HOME_ASSISTANT_TOKEN_PLACEHOLDER = 'YOUR_LONG_LIVED_ACCESS_TOKEN';
// Why the saved token is not there to use. 'encryption_unavailable' and 'decryption_failed' are
// about an encrypted token that is still on disk; 'not_persisted' says none was written, because
// there was no way to encrypt it when it was entered.
const TOKEN_RESET_RECOVERY_REASONS = new Set([
  'encryption_unavailable',
  'decryption_failed',
  'not_persisted',
]);
const HOME_ASSISTANT_OAUTH_REFRESH_SKEW_MS = 5 * 60 * 1000;
const HOME_ASSISTANT_OAUTH_RETRY_MS = 60 * 1000;

// Popup hotkey state
let popupHotkeyPressed = false;
// On native Wayland none of the client-side raise calls (moveTop, setAlwaysOnTop,
// focus) can lift an already-mapped window, so the presenter asks KWin to activate it
// by its stable title instead — in place, keeping its position, where a hide()/show()
// remap would let the compositor re-place it. Harmless no-op on compositors without
// the KWin scripting interface.
const kwinWindowRaiser = usesCompositorOwnedPlacement ? createKWinWindowRaiser({ log }) : null;
// As a layer-shell child the widget is a bottom-layer surface, which no window-level
// raise can lift; the helper's control socket moves the surface itself to the overlay
// layer and back. Only this path gets the layer raiser — every other platform and
// compositor keeps its existing raise behavior untouched.
const layerShellRaiser = isLayerShellChildProcess
  ? createLayerShellRaiser({ controlSocketPath: layerShellControlSocketPath, log })
  : null;
let layerMonitors = [];
let layerActualMonitor = null;
let layerRefreshTimer = null;
let layerOutputWasRemoved = false;
let layerRecoveryPending = false;
const layerPositions = new Map();
let layerDrag = null;
function refreshLayerPlacement() {
  if (!isLayerShellChildProcess || !isHyprland() || !mainWindow) return;
  layerMonitors = readHyprlandMonitors();
  const preferredOutput = process.env.HA_WIDGET_LAYER_SHELL_OUTPUT || config.layerShellOutputName;
  const placementOutput = layerMonitors.some((monitor) => monitor.name === preferredOutput)
    ? preferredOutput
    : layerActualMonitor?.name || process.env.HA_WIDGET_LAYER_ACTUAL_OUTPUT;
  const next = chooseLayerMonitor(layerMonitors, placementOutput);
  if (!next) {
    layerOutputWasRemoved = true;
    return;
  }
  // An output change needs fresh layer roles. The helper resolves the original
  // preferred output again, falling back if it is no longer available.
  const changedOutput =
    layerOutputWasRemoved || (layerActualMonitor && layerActualMonitor.name !== next.name);
  layerOutputWasRemoved = false;
  layerActualMonitor = next;
  if (changedOutput && !isQuitting && !layerRecoveryPending) {
    layerRecoveryPending = true;
    void restartApplication().catch((error) => {
      layerRecoveryPending = false;
      log.warn('Monitor recovery failed:', error.message);
    });
    return;
  }
  placeLayerWindow(mainWindow);
  desktopPinWindows.forEach((pinWindow) => placeLayerWindow(pinWindow));
}
// The monitor surfaces are placed on, from Electron's own display layout, where there is no
// Hyprland to ask: Sway, niri and river. The surface lands on the compositor's chosen output, which
// this cannot know, so the primary display stands in for it.
function getElectronLayerMonitor() {
  try {
    const display = electronScreen.getPrimaryDisplay();
    const { bounds, workArea } = display;
    return {
      name: String(display.label || display.id),
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      workArea: {
        x: workArea.x - bounds.x,
        y: workArea.y - bounds.y,
        width: workArea.width,
        height: workArea.height,
      },
    };
  } catch (error) {
    log.warn('Could not read the display layout for layer placement:', error.message);
    return null;
  }
}

// The monitor layer surfaces are placed on.
function getLayerPlacementMonitor() {
  return isHyprland() ? layerActualMonitor : getElectronLayerMonitor();
}

// `windowSize` is the size the surface is being given, which getBounds may not report yet.
// `fixedOrigin` is where to put a surface that has no saved position when it has to stay where it
// was drawn, instead of being placed from the pin's saved x and y and the search for a free spot.
function placeLayerWindow(targetWindow, windowSize = null, fixedOrigin = null) {
  if (!layerShellRaiser || !targetWindow || targetWindow.isDestroyed()) return;
  const id = targetWindow.__desktopPinEntityId || 'main';
  // Hyprland reports its monitors and cursor, which placing the main widget and dragging need. On
  // the other compositors only the pins are placed, so they stop piling up in one corner.
  if (!isHyprland() && id === 'main') return;
  const monitor = getLayerPlacementMonitor();
  const saved = config.layerPositions?.[id]?.[monitor?.name];
  const pin = savedPinBounds(id);
  const initial =
    saved ||
    fixedOrigin ||
    (pin ? { x: pin.x - (monitor?.x || 0), y: pin.y - (monitor?.y || 0) } : null);
  const size = windowSize || targetWindow.getBounds();
  let position = clampLayerPosition(initial, size, monitor);
  if (pin && !saved && !fixedOrigin && monitor) {
    const occupied = [...desktopPinWindows.entries()]
      .filter(([entityId]) => entityId !== id)
      .map(([entityId, win]) => ({ ...win.getBounds(), ...layerPositions.get(entityId) }));
    const overlaps = (p) =>
      occupied.some(
        (other) =>
          p.x < other.x + other.width + 8 &&
          p.x + size.width + 8 > other.x &&
          p.y < other.y + other.height + 8 &&
          p.y + size.height + 8 > other.y
      );
    if (overlaps(position)) {
      const area = monitor.workArea;
      search: for (
        let y = area.y + 24;
        y + size.height <= area.y + area.height;
        y += size.height + 16
      ) {
        for (let x = area.x + 24; x + size.width <= area.x + area.width; x += size.width + 16) {
          if (!overlaps({ x, y })) {
            position = { x, y };
            break search;
          }
        }
      }
    }
  }
  layerPositions.set(id, position);
  layerShellRaiser.place(targetWindow.getTitle(), position);
}
const hyprlandConfigReloadWatcher =
  isLayerShellChildProcess || (process.platform === 'linux' && isHyprland())
    ? watchHyprlandConfigReloads({
        log,
        onReload: (event) => {
          // A reload drops the rules added at runtime, the widget's blur rule among them.
          if (event === 'configreloaded') {
            void hyprlandBlur.reapplyWidgetBlur();
          }
          clearTimeout(layerRefreshTimer);
          layerRefreshTimer = setTimeout(refreshLayerPlacement, 300);
        },
      })
    : null;
// Monitors the layer-shell helper reported, for the tray's "Move to Monitor"
// submenu. A layer surface cannot be dragged between monitors (the compositor
// owns its placement, so Super+drag falls through to the window behind it) —
// moving it means saving a wl_output name and relaunching through the helper
// with --output-name. The list is queried asynchronously and cached because
// tray menus are built synchronously; createTray() refreshes it and rebuilds
// the menu when the answer differs.
let layerShellMonitors = [];
let layerShellMonitorRefreshInFlight = false;
function refreshLayerShellMonitors() {
  if (!layerShellRaiser || layerShellMonitorRefreshInFlight) return;
  layerShellMonitorRefreshInFlight = true;
  layerShellRaiser
    .listOutputs()
    .then((outputs) => {
      layerShellMonitorRefreshInFlight = false;
      if (JSON.stringify(outputs) === JSON.stringify(layerShellMonitors)) return;
      layerShellMonitors = outputs;
      if (tray && !tray.isDestroyed?.()) createTray();
    })
    .catch((error) => {
      layerShellMonitorRefreshInFlight = false;
      log.debug?.('Layer-shell monitor refresh failed:', error?.message || error);
    });
}
let appliedHideOnBlur = false;
const windowAutoHide = createWindowAutoHideController({
  getWindow: () => mainWindow,
  isEnabled: () => appliedHideOnBlur && !isLayerShellChildProcess && !isQuitting,
  // Reorganize mode puts the pins in edit mode, and the pin windows are other windows: pressing one
  // blurs the main window, which would hide it and strand every pin in an edit state whose exit
  // controls (the Reorganize button, Escape) are in the window that just went away.
  isSuppressed: () => popupHotkeyPressed || desktopPinEditMode,
  hideWindow: () => hideMainWindowToTray(),
  getCursorPosition: () => electronScreen.getCursorScreenPoint(),
});
// Owns the window level, full-screen visibility, and saved position for every path that
// pops the widget up, so a hotkey press lands above full-screen video instead of behind it.
const popupWindowPresenter = createPopupWindowPresenter({
  onWillShow: () => windowAutoHide.prepareToShow(),
  getConfig: () => {
    const position =
      !usesCompositorOwnedPlacement &&
      config.windowDisplay &&
      resolveWindowDisplayPosition(config, electronScreen);
    // The presenter restores the resting window level when a raise ends, so it has to be told
    // when that level is suspended (see suspendAlwaysOnTop).
    const alwaysOnTop = wantsAlwaysOnTop();
    if (!position && alwaysOnTop === !!config.alwaysOnTop) return config;
    return { ...config, alwaysOnTop, ...(position ? { windowPosition: position } : {}) };
  },
  getWorkAreas: () => electronScreen.getAllDisplays().map((display) => display.workArea),
  supportsWindowPositioning: !usesCompositorOwnedPlacement,
  // Linux and toggle-mode popups have no key-release event. On a Mac with Always on top
  // off, leaving the widget must also give up access to other apps' full-screen Spaces.
  shouldReleaseElevationOnBlur: () =>
    usesLinuxPopupHotkeyBackend ||
    !!config?.popupHotkeyToggleMode ||
    (process.platform === 'darwin' && !wantsAlwaysOnTop()),
  requestCompositorRaise: layerShellRaiser
    ? () => layerShellRaiser.raise()
    : kwinWindowRaiser
      ? (targetWindow) => kwinWindowRaiser.raiseWindowByTitle(targetWindow.getTitle())
      : null,
  // The layer hop outlives the popup unless undone when the elevation ends.
  requestCompositorRestore: layerShellRaiser ? () => layerShellRaiser.restore() : null,
  log,
});
// The main window opens hidden and is shown once the page has applied the saved config (see
// src/main-window-reveal.cjs). Nothing here runs for a desktop-layer widget, which maps itself.
const mainWindowReveal = createMainWindowReveal({
  reveal: (reason) => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) return;
    if (reason === 'fallback') log.warn('The page did not signal it was ready; showing the window');
    // Signed in at login, macOS starts the app behind whatever the user is already doing. Showing
    // the widget without taking focus keeps their typing where it was.
    if (openedAtLogin()) {
      mainWindow.showInactive();
      return;
    }
    // The widget has no Dock icon, and macOS does not bring an app like that to the front when it
    // is opened from Finder or Spotlight: its window would show behind them, without the keyboard.
    // Not for a page that never reported in: seconds have passed, and the person has moved on.
    if (process.platform === 'darwin' && reason !== 'fallback') {
      try {
        app.focus({ steal: true });
      } catch (error) {
        log.warn('Failed to bring the app to the front before showing it:', error.message);
      }
    }
    mainWindow.show();
  },
  log,
});

function openedAtLogin() {
  if (process.platform !== 'darwin') return false;
  try {
    return app.getLoginItemSettings().wasOpenedAtLogin === true;
  } catch {
    return false;
  }
}

// Where the main widget is on screen, in Hyprland's global coordinates, while it is a layer.
function getMainLayerRect() {
  const position = layerPositions.get('main');
  if (!layerActualMonitor || !position || !mainWindow || mainWindow.isDestroyed()) return null;
  const { width, height } = mainWindow.getBounds();
  return {
    x: layerActualMonitor.x + position.x,
    y: layerActualMonitor.y + position.y,
    width,
    height,
  };
}

// With focus-follows-mouse, a raised layer widget loses focus the moment the pointer crosses a
// window on its way to it. On Hyprland the widget waits for the pointer to move off elsewhere
// instead; see src/layer-pointer-release.cjs.
let hyprlandRequestSocket = null;
const layerPointerRelease = createLayerPointerRelease({
  readCursor: () => {
    if (hyprlandRequestSocket === null) hyprlandRequestSocket = getHyprlandRequestSocket();
    return readHyprlandCursorFromSocket({ socketPath: hyprlandRequestSocket });
  },
  getRect: getMainLayerRect,
  shouldKeepWatching: () =>
    !!mainWindow &&
    !mainWindow.isDestroyed() &&
    !mainWindow.isFocused() &&
    popupWindowPresenter.isElevated(),
  onRelease: () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (popupWindowPresenter.handleWindowBlur(mainWindow)) layerBlurReleasedAt = Date.now();
  },
});

const linuxPopupHotkeyController = createLinuxPopupHotkeyController({
  globalShortcut,
  getConfig: () => config,
  getMainWindow: () => mainWindow,
  log,
  presenter: popupWindowPresenter,
  layerSurfaceMode: isLayerShellChildProcess,
  translate: (key, vars) => mainT(key, vars),
});
const desktopPinWindows = new Map();

function pinWindowIds() {
  return [...Object.keys(config?.desktopPins || {}), ...Object.keys(config?.desktopStrips || {})];
}

function savedPinBounds(id) {
  return isStripId(id) ? config?.desktopStrips?.[id]?.bounds : config?.desktopPins?.[id];
}

function setSavedPinBounds(id, bounds) {
  if (isStripId(id)) {
    const strip = config.desktopStrips?.[id];
    if (strip) strip.bounds = bounds;
  } else {
    config.desktopPins[id] = bounds;
  }
}

const desktopPinContentMinBounds = new Map();
const latestEntityStates = new Map();
// Pin windows never open a websocket, so Home Assistant's unit system (the only thing that says a
// climate entity is in degrees Fahrenheit) reaches them from the main renderer through here.
// Unlike the entity cache it is small and stays valid across unpinning, so it is not dropped then.
// Switching instance does not clear it either: the main renderer republishes it from the new
// instance's config as soon as it connects, and until then the entity cache is just as stale.
let latestHaUnitSystem = null;
let hasPublishedHaSnapshot = false;
// Coalesces 'desktop-pin-snapshot-needed' requests: pin windows created in one burst
// (repin-all, profile sync) each bootstrap before the first publish round-trips, and
// every request costs the renderer a full state-map serialization. Time-based rather
// than a pending flag so a request lost to a renderer reload stays retryable, and
// monotonic (performance.now) so a backwards wall-clock step cannot suppress requests.
let desktopPinSnapshotRequestedAt = Number.NEGATIVE_INFINITY;
const DESKTOP_PIN_SNAPSHOT_REQUEST_COALESCE_MS = 5000;
let desktopPinEditMode = false;
const hasConfiguredDesktopPins = () => pinWindowIds().length > 0;
// Hide Desktop Pins and Pause Hotkeys from the tray. Session state only: a restart brings pins and
// hotkeys back (docs/adr/0009-tray-quick-actions-are-session-state.md).
const trayQuickActions = createTrayQuickActions({
  log,
  applyPinsHidden: (hidden) => {
    // Hidden pins have no windows, so an unfinished Reorganize cannot be left with nothing to move.
    if (hidden) endDesktopPinEditModeFromMainProcess();
    syncDesktopPinWindowsWithConfig();
  },
  applyHotkeysPaused: () => {
    if (hotkeysController.portalShortcutsActive) {
      void syncPortalShortcuts({ immediate: true });
      return;
    }
    registerGlobalHotkeys();
    void Promise.resolve(registerPopupHotkey()).catch((error) =>
      log.warn('Failed to update the popup hotkey:', error?.message || error)
    );
  },
  onChange: () => refreshTrayMenu(),
});
const hasConfiguredGlobalHotkeys = () =>
  !!String(config?.popupHotkey || '').trim() ||
  (!!config?.globalHotkeys?.enabled && liveEntityHotkeys(config.globalHotkeys.hotkeys).length > 0);

/**
 * Changing hotkeys in Settings ends a pause first, so the registration it checks is real and the
 * person finds out at once if a key is taken.
 */
function resumePausedHotkeysForEdit() {
  trayQuickActions.setHotkeysPaused(false, 'hotkeys changed in Settings');
}
const localizationService = createLocalizationService({
  bundledDir: path.join(__dirname, 'locales'),
  getUserDataDir: () => app.getPath('userData'),
  appVersion: pkg.version,
  // From the system's own language list, not app.getLocale(): that is Chromium's pick among the
  // locale .pak files that ship, so it changes with electronLanguages in electron-builder.yml.
  getDetectedLocale: () =>
    detectSystemLocale(app, {
      isSupported: (locale) => localizationService.isSupportedLanguage(locale),
    }),
  getSystemLocale: () => {
    try {
      return app.getSystemLocale() || '';
    } catch {
      return '';
    }
  },
  manifestUrl: getLocalePackManifestSource(),
  // Locale pack downloads only run from IPC handlers, so the app is always ready by the time
  // net.fetch is invoked here.
  fetchImpl: (url, init) => net.fetch(url, init),
});
// Installed language packs follow the manifest on main, so an upgrade's new strings arrive without
// the user finding the Update button. Only started once the window is up; see
// schedulePostWindowStartupTasks.
const localePackRefresher = createLocalePackRefresher({
  refresh: () => localizationService.refreshInstalledLocalePacks(),
  onUpdated: () => {
    for (const target of [mainWindow, ...desktopPinWindows.values()]) {
      if (target && !target.isDestroyed()) target.webContents.send('locale-packs-updated');
    }
    if (tray && !tray.isDestroyed?.()) createTray();
    omarchyBarPublisher?.update();
  },
  log,
});
const OPAQUE_WINDOW_BACKGROUND_COLOR = '#12161e';

function isTrustedAppWebContents(candidate) {
  if (!candidate) return false;
  if (mainWindow && !mainWindow.isDestroyed() && candidate === mainWindow.webContents) {
    return true;
  }

  for (const pinWindow of desktopPinWindows.values()) {
    if (pinWindow && !pinWindow.isDestroyed() && candidate === pinWindow.webContents) {
      return true;
    }
  }
  return false;
}
let postWindowStartupTasksScheduled = false;
let deferredHomeAssistantTokenDecryptPending = false;
let deferredPlaintextTokenMigrationPending = false;
let deferredSecureConfigResolutionInProgress = false;
let homeAssistantOAuthClient = null;
let cloudSyncClient = null;
let homeAssistantOAuthRefreshTimer = null;

// The OS build cannot change while the app runs. Windows before 11 22H2 cannot blur behind the
// window, so the widget draws the solid panel there and never asks for acrylic.
const NATIVE_GLASS_SUPPORTED = supportsNativeGlass({
  platform: process.platform,
  release: os.release(),
});

function resolveFrostedGlassConfig(currentConfig = config, overrideFrostedGlass) {
  return typeof overrideFrostedGlass === 'boolean'
    ? overrideFrostedGlass
    : !!currentConfig?.frostedGlass;
}

// Whether Chromium draws the windows on the CPU (no GPU, or one its blocklist turns off). The
// renderer then holds the seasonal art still, which would otherwise keep a core busy all month.
// Asked each time: a GPU process that gives up moves a running app onto software rendering. Until
// Chromium's first GPU report (gpu-info-update, under a second after start) every machine reads as
// software, GPU or not, so the answer is no until then: otherwise every GPU machine would start
// with the art still and set it moving a second later.
let gpuInfoReported = false;
function rendersInSoftware() {
  if (!gpuInfoReported) return false;
  try {
    return isSoftwareRendering(app.getGPUFeatureStatus());
  } catch {
    return false;
  }
}

// On native Wayland (and as a layer surface) an opaque window is given a larger surface and no
// shape, which leaves a square plate behind the rounded pins and shifts the widget; the windows
// are transparent there whatever the opacity, and CSS draws it.
function windowsAreAlwaysTransparent() {
  return (
    shouldUseTransparentWindow(process.platform, process.env) ||
    (process.platform === 'linux' && (usesCompositorOwnedPlacement || isLayerShellChildProcess))
  );
}

function getWindowTransparencyOptions(currentConfig = config) {
  let transparent = windowsAreAlwaysTransparent();

  // Windows keeps a transparent window in both glass and non-glass modes so
  // opacity can be applied to background surfaces without fading tiles/controls.
  if (process.platform === 'win32') {
    transparent = true;
  }

  // On Linux, if transparency is not already enabled via env override, but the user
  // has configured an opacity less than 1.0, we must enable transparent window
  // to allow CSS-based transparency to render. Otherwise, the window is opaque
  // and native opacity adjustments are ignored/unsupported by the compositor.
  if (
    process.platform === 'linux' &&
    !transparent &&
    currentConfig &&
    typeof currentConfig.opacity === 'number' &&
    currentConfig.opacity < 1
  ) {
    transparent = true;
  }

  return {
    transparent,
    backgroundColor: transparent ? '#00000000' : OPAQUE_WINDOW_BACKGROUND_COLOR,
  };
}

function shouldUseNativeWindowOpacity(currentConfig = config) {
  const transparencyOptions = getWindowTransparencyOptions(currentConfig);
  return !currentConfig?.ui?.opaquePanels && !transparencyOptions.transparent;
}

function applyWindowOpacity(targetWindow, opacity, currentConfig = config) {
  if (!targetWindow || targetWindow.isDestroyed()) return Math.max(0.5, Math.min(1, opacity || 1));
  const safeOpacity = Math.max(0.5, Math.min(1, opacity || 1));
  targetWindow.setOpacity(shouldUseNativeWindowOpacity(currentConfig) ? safeOpacity : 1);
  return safeOpacity;
}

// Use the same effective opacity for the widget and pins, including slider previews.
// The return value stays the user's preference so an opaque preset never overwrites it.
function applyWindowOpacityToAll(opacity, currentConfig = config) {
  const safeOpacity = Math.max(0.5, Math.min(1, opacity || 1));
  for (const target of [mainWindow, ...desktopPinWindows.values()]) {
    try {
      applyWindowOpacity(target, safeOpacity, currentConfig);
    } catch (error) {
      log.warn('Failed to apply window opacity:', error.message);
    }
  }
  return safeOpacity;
}

function mainT(key, vars = {}) {
  return localizationService.translate(config?.ui?.language || 'auto', key, vars);
}

// The language mainT is answering in, for pages that have to say so (the sign-in result in a browser).
function mainLocale() {
  return localizationService.getLocaleBootstrap(config?.ui?.language || 'auto').activeLocale;
}

// Shared helpers (profile-sync-core.js, src/cloud-sync-path.cjs,
// src/profile-sync-rewrite-transaction.cjs) throw English messages that are also catalog
// keys, so they are translated where they reach the renderer. Text without a catalog entry
// (OS errors, text that is already translated) passes through unchanged. The failures that
// carry a code are worded by describeKnownProfileSyncFailure instead.
function mainTError(errorOrMessage) {
  const known = describeKnownProfileSyncFailure(errorOrMessage, mainT);
  if (known) return known;
  const message =
    typeof errorOrMessage === 'string'
      ? errorOrMessage
      : errorOrMessage?.message || String(errorOrMessage ?? '');
  return message ? mainT(message) : message;
}

// Hotkey changes roll back on failure; when the rollback fails as well, report both.
function withRollbackWarning(message, rollbackWarning) {
  if (!rollbackWarning) return message;
  return mainT('{{error}}. Rollback failed: {{warning}}', {
    error: message,
    warning: rollbackWarning,
  });
}

function finishSmokeTest(success, error = '') {
  if (!IS_SMOKE_TEST_MODE || smokeTestFinished) return;
  smokeTestFinished = true;
  if (smokeTestTimeout) {
    clearTimeout(smokeTestTimeout);
    smokeTestTimeout = null;
  }

  if (success) {
    const persistence = configStore.flushSync();
    if (!persistence.success) {
      success = false;
      error = `Configuration flush failed: ${persistence.error}`;
    }
  }

  isQuitting = true;
  setImmediate(async () => {
    desktopPinWindows.forEach((pinWindow) => {
      if (pinWindow && !pinWindow.isDestroyed()) {
        pinWindow.destroy();
      }
    });
    desktopPinWindows.clear();
    alertPopupManager.closeAll();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.destroy();
    }
    if (tray && !tray.isDestroyed?.()) {
      tray.destroy();
    }
    destroyTrayEntityIcons();
    try {
      await session.defaultSession.flushStorageData();
    } catch (storageError) {
      success = false;
      error = `Failed to flush smoke-test session storage: ${storageError.message}`;
    }

    const cleanup = removeSmokeTestProfile(smokeTestUserDataPath, smokeTestTempRootPath);
    if (!cleanup.success) {
      if (process.platform === 'win32') {
        // Windows keeps profile files locked until this process exits, so the
        // launcher is responsible for removing the retained directory afterwards.
        log.warn(`HA_WIDGET_SMOKE_TEST_PROFILE_RETAINED: ${smokeTestUserDataPath}`);
        console.warn(`HA_WIDGET_SMOKE_TEST_PROFILE_RETAINED: ${smokeTestUserDataPath}`);
      } else {
        success = false;
        error = `Failed to remove isolated smoke-test profile: ${cleanup.error}`;
      }
    } else {
      smokeTestUserDataPath = '';
    }

    if (success) {
      log.info('HA_WIDGET_SMOKE_TEST_OK');
      console.log('HA_WIDGET_SMOKE_TEST_OK');
    } else {
      const message = error || 'Packaged runtime smoke test failed';
      log.error(`HA_WIDGET_SMOKE_TEST_FAILED: ${message}`);
      console.error(`HA_WIDGET_SMOKE_TEST_FAILED: ${message}`);
    }
    const resultLine = success
      ? 'HA_WIDGET_SMOKE_TEST_OK'
      : `HA_WIDGET_SMOKE_TEST_FAILED: ${error || 'Packaged runtime smoke test failed'}`;
    const written = writeSmokeTestResult(resultLine);
    if (!written.success) {
      success = false;
      console.error(
        `HA_WIDGET_SMOKE_TEST_FAILED: Could not write the result file: ${written.error}`
      );
    }
    app.exit(success ? 0 : 1);
  });
}

function maybeFinishSmokeTest() {
  if (
    IS_SMOKE_TEST_MODE &&
    smokeTestRendererLoaded &&
    smokeTestRendererReady &&
    smokeTestTrayReady &&
    mainWindow &&
    !mainWindow.isDestroyed()
  ) {
    finishSmokeTest(true);
  }
}

function startSmokeTestTimeout() {
  if (!IS_SMOKE_TEST_MODE || smokeTestTimeout || smokeTestFinished) return;
  smokeTestTimeout = setTimeout(() => {
    finishSmokeTest(false, 'Timed out waiting for the renderer and tray to initialize');
  }, 20000);
}

const { createDevReloadController } = require('./src/main/dev-reload.cjs');
const { closeDevReloadWatchers, startDevLiveReloadWatchers } = createDevReloadController({
  IS_DEV_MODE,
  get mainWindow() {
    return mainWindow;
  },
  get isQuitting() {
    return isQuitting;
  },
  desktopPinWindows,
  appRoot: __dirname,
});

function isPortableBuild() {
  if (!app.isPackaged) return false;
  const env = process.env || {};
  return Boolean(
    env.PORTABLE_EXECUTABLE_DIR ||
    env.PORTABLE_EXECUTABLE_FILE ||
    env.PORTABLE_EXECUTABLE_APP_FILENAME
  );
}

function ensureUpdateConfigDefaults(target) {
  if (!target || typeof target !== 'object') return target;
  target.updates = {
    allowPrerelease: false,
    anonymousUsagePing: false,
    ...(target.updates || {}),
  };
  target.updates.allowPrerelease = target.updates.allowPrerelease === true;
  target.updates.anonymousUsagePing = target.updates.anonymousUsagePing === true;
  return target;
}

/**
 * Keep the Home Assistant profile marker bounded and well-typed. The marker
 * records which HA-authored profile this desktop last applied, for revision
 * drift reporting through the companion protocol.
 */
function ensureHaProfileConfigDefaults(target) {
  if (!target || typeof target !== 'object') return target;
  const haProfile =
    target.haProfile && typeof target.haProfile === 'object' ? target.haProfile : {};
  const activeProfileId =
    typeof haProfile.activeProfileId === 'string'
      ? haProfile.activeProfileId.trim().slice(0, 64)
      : '';
  target.haProfile = {
    activeProfileId,
    revision:
      activeProfileId && Number.isInteger(haProfile.revision) && haProfile.revision >= 0
        ? haProfile.revision
        : 0,
    appliedAt:
      activeProfileId && typeof haProfile.appliedAt === 'string'
        ? haProfile.appliedAt.slice(0, 64)
        : '',
  };
  return target;
}

const TIME_DISPLAY_FORMATS = new Set(['system', '12-hour', '24-hour']);
const DATE_DISPLAY_FORMATS = new Set(['system', 'weekday-short', 'long', 'numeric']);

/**
 * Keep clock preferences constrained to formats the renderer understands.
 * Existing profiles only stored a 24-hour boolean, so preserve that behavior
 * while they are migrated to the explicit time format setting.
 *
 * Only `true` carries an intent to migrate. `false` was the default nobody chose, and it
 * meant "no hour12 option", i.e. whatever the active locale does — so it becomes 'system'
 * rather than '12-hour', which would flip 14:30 to 2:30 PM for every user on a 24-hour
 * locale the first time they open 3.8.0.
 */
function ensureDateTimeFormatConfigDefaults(target, options = {}) {
  if (!target || typeof target !== 'object') return target;
  target.ui = target.ui && typeof target.ui === 'object' ? target.ui : {};

  if (!TIME_DISPLAY_FORMATS.has(target.ui.timeFormat)) {
    target.ui.timeFormat =
      options.migrateLegacyClock === true && target.ui.use24HourClock === true
        ? '24-hour'
        : 'system';
  }
  if (!DATE_DISPLAY_FORMATS.has(target.ui.dateFormat)) {
    // Matches the date card shown before date formats were configurable.
    target.ui.dateFormat = 'weekday-short';
  }

  // Keep this legacy field as a compatibility alias for older synced profiles.
  target.ui.use24HourClock = target.ui.timeFormat === '24-hour';
  return target;
}

/**
 * Default new profiles to the Omarchy palette, but preserve either saved boolean. Older
 * versions exposed the same switch, so false may be a deliberate opt-out, not just a default.
 */
function ensureFollowOmarchyDefault(target) {
  if (!target || typeof target !== 'object') return target;
  target.ui = target.ui && typeof target.ui === 'object' ? target.ui : {};
  if (typeof target.ui.followOmarchy !== 'boolean') {
    target.ui.followOmarchy = true;
  }
  target.omarchyThemeDefaultApplied = true;
  return target;
}

function hasDeferredSecureConfigWork() {
  return (
    deferredHomeAssistantTokenDecryptPending ||
    deferredPlaintextTokenMigrationPending ||
    profileSyncEngine.hasDeferredPassphrase()
  );
}

function sanitizeConfigForRenderer(inputConfig) {
  const cloned = JSON.parse(JSON.stringify(inputConfig || {}));
  if (cloned.profileSync) {
    profileSyncEngine.redactForRenderer(cloned.profileSync);
  }
  // The marker is runtime-only. It is never read from or written to a user
  // profile, including when the connected overlay is active.
  delete cloned.developmentDemo;
  if (IS_CLIMATE_DEMO_MODE) {
    cloned.developmentDemo = { climate: true, mode: 'isolated' };
  } else if (IS_CLIMATE_DEMO_OVERLAY_MODE) {
    cloned.developmentDemo = { climate: true, mode: 'overlay' };
  }
  cloned.desktopAppearance = omarchyThemeWatcher?.get() || null;
  cloned.omarchyBarEntities = getOmarchyBarEntities().all;
  cloned.desktopCapabilities = {
    layerMode: isLayerShellChildProcess,
    canDrag: isLayerShellChildProcess && isHyprland(),
    hyprland: isHyprland(),
    alwaysTransparentWindows: windowsAreAlwaysTransparent(),
    isolatedProfile: IS_ISOLATED_PROFILE,
    nativeGlassSupported: NATIVE_GLASS_SUPPORTED,
    systemColorScheme: getSystemColorScheme(),
    softwareRendering: rendersInSoftware(),
  };
  cloned.serverRegistry = serverRegistry.snapshot();
  cloned.configRevision = configStore.revision();
  cloned.secureStoragePending = hasDeferredSecureConfigWork();
  if (configRecoveryNotice) {
    cloned.configRecovery = { ...configRecoveryNotice };
  }
  return cloned;
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Who may call each IPC channel is the route table's to decide (src/ipc-routes.cjs). Its sender
// roles are the main window, the desktop pin windows and the pop-up alert cards.
const ipcRoutes = createIpcRoutes({
  ipcMain,
  BrowserWindow,
  log,
  roles: {
    main: () => [{ window: mainWindow }],
    'desktop-pin': () => [...desktopPinWindows].map(([entityId, window]) => ({ window, entityId })),
    'alert-popup': () => alertPopupManager.list().map((popup) => ({ window: popup.window, popup })),
  },
  queues: { config: serializeConfigMutationHandler },
});

function normalizeIpcEntityIdForKey(entityId) {
  return normalizeEntityIdForObjectKey(entityId, normalizeEntityId);
}

const { createPinActionsController } = require('./src/main/pin-actions.cjs');
const {
  normalizeDesktopPinActionError,
  normalizeDesktopPinActionResponse,
  settleDesktopPinActionRequest,
  forwardDesktopPinActionToMainWindow,
} = createPinActionsController({
  get mainWindow() {
    return mainWindow;
  },
  mainT,
  isPlainObject,
});

function getDesktopPinCascadeOrigin(index = 0) {
  const primaryDisplay = electronScreen.getPrimaryDisplay();
  const workArea = primaryDisplay?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
  return {
    x: workArea.x + 24 + (index % 4) * 28,
    y: workArea.y + 24 + (index % 6) * 28,
  };
}

/**
 * A pin's saved bounds, held to its minimum and maximum size and to a work area.
 *
 * The position is held to the screen only when the caller says `clampPosition` (a pin the user just
 * moved). Any other caller is reading what is saved, and a saved position on a monitor that is not
 * connected right now must survive that: the monitor may only be late to enumerate at login, or
 * unplugged for a trip, and the pin should come back to it. The window itself is always placed on
 * screen (see getDesktopPinWindowBounds), so the pin stays reachable meanwhile.
 */
function clampDesktopPinBounds(
  bounds = {},
  entityId = '',
  fallbackIndex = 0,
  previousBounds = null,
  { clampPosition = false } = {}
) {
  // A default parameter does not cover null, and a pin saved as null or text would throw below.
  if (!isPlainObject(bounds)) bounds = {};
  const baseBounds = getDesktopPinBaseBounds(entityId);
  const cascadeOrigin = getDesktopPinCascadeOrigin(fallbackIndex);

  const width = Number.isFinite(Number(bounds.width))
    ? Math.round(Number(bounds.width))
    : baseBounds.width;
  const height = Number.isFinite(Number(bounds.height))
    ? Math.round(Number(bounds.height))
    : baseBounds.height;
  const x = Number.isFinite(Number(bounds.x)) ? Math.round(Number(bounds.x)) : cascadeOrigin.x;
  const y = Number.isFinite(Number(bounds.y)) ? Math.round(Number(bounds.y)) : cascadeOrigin.y;

  const clampedBounds = clampDesktopPinBoundsWithWorkArea(bounds, {
    entityId,
    contentMinBounds: desktopPinContentMinBounds.get(entityId) || null,
    fallbackOrigin: cascadeOrigin,
    workArea: getDesktopPinWorkArea({ x, y, width, height }),
    previousBounds,
  });
  const savedPositionIsOffScreen =
    !clampPosition &&
    !boundsVisibleOnAnyWorkArea(
      { x, y, width: clampedBounds.width, height: clampedBounds.height },
      electronScreen.getAllDisplays().map((display) => display.workArea)
    );
  if (usesCompositorOwnedPlacement || savedPositionIsOffScreen) {
    // Native Wayland owns placement. Keep valid coordinates as opaque
    // persisted metadata so an unrelated save cannot replace an X11 or
    // multi-monitor position that Electron cannot apply in this session.
    // A position on no connected monitor is kept the same way (see above).
    if (Number.isFinite(Number(bounds.x))) {
      clampedBounds.x = Math.round(Number(bounds.x));
    }
    if (Number.isFinite(Number(bounds.y))) {
      clampedBounds.y = Math.round(Number(bounds.y));
    }
  }
  return clampedBounds;
}

function getDesktopPinWorkArea(bounds) {
  const display = electronScreen.getDisplayMatching(bounds);
  return (
    display?.workArea ||
    electronScreen.getPrimaryDisplay()?.workArea || { x: 0, y: 0, width: 1280, height: 720 }
  );
}

/**
 * Native window bounds for a pin's saved bounds. Saved sizes are at 100% "Text and control
 * size"; the window is scaled by the current setting so the zoomed content still fits.
 */
function getDesktopPinWindowBounds(entityId, pinBounds, workArea = null) {
  const scale = config?.ui?.scale;
  const windowBounds = getDesktopPinWindowBoundsInWorkArea(pinBounds, {
    entityId,
    contentMinBounds: desktopPinContentMinBounds.get(entityId) || null,
    fallbackOrigin: getDesktopPinCascadeOrigin(0),
    workArea: workArea || getDesktopPinWorkArea(pinBounds),
    scale,
  });
  if (usesCompositorOwnedPlacement) {
    windowBounds.x = pinBounds.x;
    windowBounds.y = pinBounds.y;
  }
  return windowBounds;
}

// Moving a pin only changes its position; its saved size stays the 100% size.
function getDesktopPinBoundsFromWindow(entityId, pinWindow) {
  const { x, y } = pinWindow.getBounds();
  return getDesktopPinBounds(
    entityId,
    { ...savedPinBounds(entityId), x, y },
    { clampPosition: true }
  );
}

function applyDesktopPinBoundsToWindow(
  targetWindow,
  nextBounds,
  workArea = null,
  layerOrigin = null
) {
  if (!targetWindow || targetWindow.isDestroyed() || !nextBounds) return;
  try {
    targetWindow.__desktopPinApplyingBounds = true;
    const windowBounds = getDesktopPinWindowBounds(
      targetWindow.__desktopPinEntityId,
      nextBounds,
      workArea
    );
    if (usesCompositorOwnedPlacement) {
      targetWindow.setSize(windowBounds.width, windowBounds.height);
    } else {
      targetWindow.setBounds(windowBounds);
    }
    applyDesktopPinWindowShape(targetWindow, windowBounds);
    if (isLayerShellChildProcess) {
      placeLayerWindow(
        targetWindow,
        { width: windowBounds.width, height: windowBounds.height },
        layerOrigin
      );
    }
    targetWindow.__desktopPinApplyingBounds = false;
  } catch (error) {
    targetWindow.__desktopPinApplyingBounds = false;
    log.warn('Failed to apply desktop pin bounds update:', error.message);
  }
}

/** Does the pin's window sit where its saved bounds put it? */
function desktopPinWindowIsPlaced(window, entityId, bounds) {
  const current = window.getBounds();
  const placed = getDesktopPinWindowBounds(entityId, bounds);
  return (
    current.x === placed.x &&
    current.y === placed.y &&
    current.width === placed.width &&
    current.height === placed.height
  );
}

function applyDesktopPinBoundsToWindowIfMoved(window, entityId, bounds) {
  if (desktopPinWindowIsPlaced(window, entityId, bounds)) return false;
  applyDesktopPinBoundsToWindow(window, bounds);
  return true;
}

async function syncDesktopPinContentMinBounds(entityId, minBounds = {}) {
  const normalizedEntityId = normalizeEntityId(entityId);
  if (!normalizedEntityId) {
    return { success: false, error: 'Invalid entity ID' };
  }

  if (getDesktopPinDomain(normalizedEntityId) !== 'scene') {
    return { success: false, error: 'Content-aware minimums only apply to scene desktop pins' };
  }

  if (!config?.desktopPins?.[normalizedEntityId]) {
    return { success: false, error: 'Desktop pin does not exist' };
  }

  const normalizedMinBounds = normalizeDesktopPinContentMinBounds(minBounds);
  if (!normalizedMinBounds) {
    return { success: false, error: 'Invalid content minimum bounds' };
  }

  const previousMinBounds = desktopPinContentMinBounds.get(normalizedEntityId);
  desktopPinContentMinBounds.set(normalizedEntityId, normalizedMinBounds);

  const currentBounds = config.desktopPins[normalizedEntityId];
  const clampedBounds = clampDesktopPinBounds(currentBounds, normalizedEntityId, 0, currentBounds);
  if (usesCompositorOwnedPlacement) {
    clampedBounds.x = currentBounds.x;
    clampedBounds.y = currentBounds.y;
  }
  const boundsChanged =
    clampedBounds.x !== currentBounds.x ||
    clampedBounds.y !== currentBounds.y ||
    clampedBounds.width !== currentBounds.width ||
    clampedBounds.height !== currentBounds.height;

  if (boundsChanged) {
    const persistence = await configStore.apply(
      (current) => {
        current.desktopPins[normalizedEntityId] = clampedBounds;
      },
      { origin: 'desktop-pin-bounds' }
    );
    if (!persistence.success) {
      if (previousMinBounds) {
        desktopPinContentMinBounds.set(normalizedEntityId, previousMinBounds);
      } else {
        desktopPinContentMinBounds.delete(normalizedEntityId);
      }
      return {
        success: false,
        error: mainT('Failed to save desktop pin size: {{error}}', { error: persistence.error }),
      };
    }
    const { runtimeWarnings } = persistence;
    await runPostSaveSideEffect(runtimeWarnings, 'desktop pin minimum bounds', () =>
      applyDesktopPinBoundsToWindow(desktopPinWindows.get(normalizedEntityId), clampedBounds)
    );
    await runPostSaveSideEffect(runtimeWarnings, 'desktop pin bounds update', () =>
      sendDesktopPinUpdate(normalizedEntityId, { type: 'bounds' })
    );
    return {
      success: true,
      minBounds: normalizedMinBounds,
      pinBounds: config.desktopPins[normalizedEntityId],
      resized: true,
      ...(runtimeWarnings.length ? { runtimeWarnings } : {}),
    };
  }

  return {
    success: true,
    minBounds: normalizedMinBounds,
    pinBounds: config.desktopPins[normalizedEntityId],
    resized: boundsChanged,
  };
}

function normalizeDesktopPinsConfig(targetConfig) {
  if (!isPlainObject(targetConfig)) return targetConfig;
  const sourcePins = isPlainObject(targetConfig.desktopPins) ? targetConfig.desktopPins : {};
  const nextPins = {};
  let index = 0;

  Object.entries(sourcePins).forEach(([entityId, bounds]) => {
    const normalizedEntityId = normalizeEntityId(entityId);
    // An entry that is not an object holds nothing to restore, so it is dropped rather than
    // failing the whole config (which would reset every setting and block every save).
    if (!normalizedEntityId || isStripId(normalizedEntityId) || !isPlainObject(bounds)) return;
    nextPins[normalizedEntityId] = clampDesktopPinBounds(bounds, normalizedEntityId, index++);
  });

  targetConfig.desktopPins = nextPins;
  targetConfig.desktopStrips = normalizeStrips(targetConfig.desktopStrips, (bounds, id) =>
    clampDesktopPinBounds(bounds, id, index++)
  );
  return targetConfig;
}

/**
 * The window's saved size and position go straight into its options. A hand-edited or damaged
 * value (null, text, zero) would abort startup after the single-instance lock is taken, leaving
 * a process with no window that swallows every relaunch, so such a value falls back to the default.
 */
function normalizeWindowGeometryConfig(targetConfig) {
  if (!isPlainObject(targetConfig)) return targetConfig;
  const isCoordinate = (value) => typeof value === 'number' && Number.isFinite(value);
  const size = targetConfig.windowSize;
  // The minimum the window is created with, which grows with "Text and control size". A window
  // dragged down to a sliver once saved that size, and opened as a window with its buttons out of
  // reach on every start after; a size saved under a smaller text size is raised the same way.
  const minimum = getMainWindowMinimumSizeForConfig(targetConfig);
  targetConfig.windowSize =
    isPlainObject(size) && isCoordinate(size.width) && isCoordinate(size.height)
      ? {
          width: Math.min(16384, Math.max(minimum.width, Math.round(size.width))),
          height: Math.min(16384, Math.max(minimum.height, Math.round(size.height))),
        }
      : { ...DEFAULT_WINDOW_SIZE };
  const position = targetConfig.windowPosition;
  if (!(isPlainObject(position) && isCoordinate(position.x) && isCoordinate(position.y))) {
    targetConfig.windowPosition = { x: 100, y: 100 };
  }
  return targetConfig;
}

function normalizeTrayEntitiesConfigInPlace(targetConfig) {
  if (!isPlainObject(targetConfig)) return targetConfig;
  targetConfig.trayEntities = normalizeTrayEntitiesConfig(targetConfig.trayEntities);
  return targetConfig;
}

function resolveDesktopPinSupportDecision(entityId, supportInfo = null) {
  const normalizedEntityId = normalizeEntityId(entityId);
  const fallbackProfile = resolveDesktopPinProfile(normalizedEntityId);
  if (!normalizedEntityId) return fallbackProfile;
  if (!isPlainObject(supportInfo)) return fallbackProfile;

  const sanitizedSupportInfo = sanitizeDesktopPinSupportInfo(supportInfo, normalizedEntityId);
  if (sanitizedSupportInfo.entityId !== normalizedEntityId) {
    return fallbackProfile;
  }

  return {
    ...fallbackProfile,
    ...sanitizedSupportInfo,
  };
}

// Pins made a moment ago whose windows have not said so yet: each wears a ring for a moment once
// its window is up, so the eye finds it wherever it opened.
const desktopPinsToHighlight = new Set();

// Where a newly pinned tile opens, and what to call the place (`where`):
// - 'beside-widget': the first pin a person makes opens next to the widget, where they are
//   looking. On a wide screen the corner is a long way off.
// - 'top-right': the top-right quarter of the widget's monitor. Later pins collect there, in the
//   first free spot from the corner clear of the other pins and the widget, and so does a first
//   pin with no room beside the widget.
// - 'desktop': the desktop decides (a native Wayland window cannot be placed); the origin is
//   only what is saved.
// - 'elsewhere': anywhere else, and wherever this cannot be sure of the place: a full screen (a
//   null origin, so the pin cascades from the top-left), and the layer surfaces of Sway, niri and
//   river, which land on an output the app cannot ask about.
function getDesktopPinOpenPlacement(entityId, strip = null) {
  const decidedByDesktop = usesCompositorOwnedPlacement && !isLayerShellChildProcess;
  try {
    const layerMonitor = isLayerShellChildProcess ? getLayerPlacementMonitor() : null;
    // Under Wayland a window does not know where it is, so only a normal window's position says
    // where the widget sits; a layer widget keeps its own record, on Hyprland only.
    const mainBounds = isLayerShellChildProcess
      ? getMainLayerRect()
      : !decidedByDesktop && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()
        ? mainWindow.getBounds()
        : null;
    const workArea = layerMonitor
      ? {
          x: layerMonitor.x + layerMonitor.workArea.x,
          y: layerMonitor.y + layerMonitor.workArea.y,
          width: layerMonitor.workArea.width,
          height: layerMonitor.workArea.height,
        }
      : (mainBounds
          ? electronScreen.getDisplayMatching(mainBounds)
          : electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint())
        )?.workArea;
    const savedPins = pinWindowIds()
      .map((id) => [id, savedPinBounds(id)])
      .filter(([otherId, bounds]) => otherId !== entityId && isPlainObject(bounds));
    // A layer pin sits where it was last placed or dragged to (layerPositions, in its monitor's
    // own coordinates), which its saved x and y do not follow.
    const pins = layerMonitor
      ? [...desktopPinWindows.entries()]
          .filter(([otherId]) => otherId !== entityId && layerPositions.has(otherId))
          .map(([otherId, pinWindow]) => {
            const position = layerPositions.get(otherId);
            return {
              ...pinWindow.getBounds(),
              x: layerMonitor.x + position.x,
              y: layerMonitor.y + position.y,
            };
          })
      : savedPins.map(([otherId, bounds]) => getDesktopPinWindowBounds(otherId, bounds));
    const size = strip
      ? getDesktopPinWindowBounds(
          entityId,
          { x: workArea.x, y: workArea.y, ...stripSize(strip) },
          workArea
        )
      : getDesktopPinBaseBounds(entityId, config?.ui?.scale);
    if (mainBounds && !savedPins.length) {
      const origin = findDesktopPinOriginBeside({ size, workArea, beside: mainBounds });
      if (origin) return { origin, where: 'beside-widget' };
    }
    const occupied = mainBounds ? [...pins, mainBounds] : pins;
    const origin = findFreeDesktopPinOrigin({ size, workArea, occupied });
    if (decidedByDesktop) return { origin, where: 'desktop' };
    // Off Hyprland a layer pin lands on whichever output the compositor chose, and the layout
    // used here is only Electron's guess at it.
    if (!origin || (isLayerShellChildProcess && !isHyprland())) {
      return { origin, where: 'elsewhere' };
    }
    const inTopRight =
      origin.x + size.width / 2 >= workArea.x + workArea.width / 2 &&
      origin.y + size.height / 2 <= workArea.y + workArea.height / 2;
    return { origin, where: inTopRight ? 'top-right' : 'elsewhere' };
  } catch (error) {
    log.warn('Could not find a free spot for the desktop pin:', error.message);
    return { origin: null, where: decidedByDesktop ? 'desktop' : 'elsewhere' };
  }
}

async function pinEntityToDesktopInternal(entityId, supportInfo = null) {
  const normalizedEntityId = normalizeEntityId(entityId);
  if (!normalizedEntityId) {
    return { success: false, error: 'Invalid entity ID' };
  }

  const supportProfile = resolveDesktopPinSupportDecision(normalizedEntityId, supportInfo);
  if (!supportProfile.supported) {
    return {
      success: false,
      error: supportProfile.reason || 'Desktop pin not supported yet',
      supportProfile,
    };
  }

  const favorites = new Set((config.favoriteEntities || []).map(normalizeEntityId).filter(Boolean));
  if (!favorites.has(normalizedEntityId)) {
    return {
      success: false,
      error: mainT('Only Quick Access entities can be pinned in this version'),
      supportProfile,
    };
  }

  const existed = !!config?.desktopPins?.[normalizedEntityId];
  // A new pin would otherwise open hidden; pinning shows every pin again.
  trayQuickActions.setPinsHidden(false, 'entity pinned');
  // After the pins are showing: a free spot is one their windows are not in.
  const opening = existed ? null : getDesktopPinOpenPlacement(normalizedEntityId);
  if (opening) desktopPinsToHighlight.add(normalizedEntityId);
  const persistence = await configStore.apply(
    (current) => {
      current.desktopPins = current.desktopPins || {};
      // A new pin opens where this says, not where a pin of the same entity was once dragged to
      // as a layer surface.
      if (opening && current.layerPositions?.[normalizedEntityId]) {
        current.layerPositions = { ...current.layerPositions };
        delete current.layerPositions[normalizedEntityId];
      }
      current.desktopPins[normalizedEntityId] = getDesktopPinBounds(
        normalizedEntityId,
        current.desktopPins[normalizedEntityId] || opening?.origin
      );
      normalizeDesktopPinsConfig(current);
      normalizeTrayEntitiesConfigInPlace(current);
    },
    { origin: 'desktop-pins', focusEntityId: normalizedEntityId }
  );
  if (!persistence.success) {
    desktopPinsToHighlight.delete(normalizedEntityId);
    return {
      success: false,
      error: mainT('Failed to save desktop pin: {{error}}', { error: persistence.error }),
      supportProfile,
    };
  }
  const { runtimeWarnings } = persistence;
  return {
    success: true,
    pinned: true,
    existed,
    supportProfile,
    pinBounds: config.desktopPins[normalizedEntityId],
    // Where a new pin opened, for the renderer to say (see getDesktopPinOpenPlacement).
    ...(opening ? { placement: opening.where } : {}),
    ...(runtimeWarnings.length ? { runtimeWarnings } : {}),
  };
}

async function unpinEntityFromDesktopInternal(entityId) {
  const normalizedEntityId = normalizeEntityId(entityId);
  if (!normalizedEntityId) {
    return { success: false, error: 'Invalid entity ID' };
  }

  const previousMinBounds = desktopPinContentMinBounds.get(normalizedEntityId);
  desktopPinContentMinBounds.delete(normalizedEntityId);
  desktopPinsToHighlight.delete(normalizedEntityId);
  const persistence = await configStore.apply(
    (current) => {
      if (current.desktopPins?.[normalizedEntityId]) {
        delete current.desktopPins[normalizedEntityId];
      }
    },
    { origin: 'desktop-pins' }
  );
  if (!persistence.success) {
    if (previousMinBounds) {
      desktopPinContentMinBounds.set(normalizedEntityId, previousMinBounds);
    }
    return {
      success: false,
      error: mainT('Failed to save desktop pin removal: {{error}}', { error: persistence.error }),
    };
  }
  const { runtimeWarnings } = persistence;
  return {
    success: true,
    pinned: false,
    ...(runtimeWarnings.length ? { runtimeWarnings } : {}),
  };
}

function applyWindowEffectsToWindow(targetWindow, currentConfig, overrideFrostedGlass) {
  if (!targetWindow || targetWindow.isDestroyed()) return;
  const transparencyOptions = getWindowTransparencyOptions(currentConfig);
  const enabled = resolveFrostedGlassConfig(currentConfig, overrideFrostedGlass);

  if (
    process.platform === 'win32' &&
    NATIVE_GLASS_SUPPORTED &&
    typeof targetWindow.setBackgroundMaterial === 'function'
  ) {
    try {
      targetWindow.setBackgroundMaterial(enabled ? 'acrylic' : 'none');
    } catch (error) {
      log.warn('Failed to set background material:', error.message);
    }
  } else if (process.platform === 'darwin') {
    if (typeof targetWindow.setVibrancy === 'function') {
      try {
        targetWindow.setVibrancy(enabled ? 'sidebar' : null);
      } catch (error) {
        log.warn('Failed to set vibrancy:', error.message);
      }
    }
    if (typeof targetWindow.setVisualEffectState === 'function') {
      try {
        targetWindow.setVisualEffectState(enabled ? 'active' : 'inactive');
      } catch (error) {
        log.warn('Failed to set visual effect state:', error.message);
      }
    }
  }

  try {
    targetWindow.setBackgroundColor(transparencyOptions.backgroundColor);
  } catch (error) {
    log.warn('Failed to set background color:', error.message);
  }
}

function wireWindowEffectsRefresh(targetWindow, currentConfigProvider, overrideFrostedGlass) {
  // The refresh only exists to keep acrylic painted; without it there is nothing to refresh.
  if (!targetWindow || process.platform !== 'win32' || !NATIVE_GLASS_SUPPORTED) return;

  const refreshEffects = () => {
    const currentConfig =
      typeof currentConfigProvider === 'function' ? currentConfigProvider() : currentConfigProvider;
    // A function reads the override at refresh time: a Settings preview of the frosted glass
    // switch is not saved, and the saved value must not replace it on the next focus change.
    const override =
      typeof overrideFrostedGlass === 'function' ? overrideFrostedGlass() : overrideFrostedGlass;
    applyWindowEffectsToWindow(targetWindow, currentConfig, override);
  };

  let followUpTimers = [];
  const scheduleRefresh = () => {
    // Focus, blur, show and restore arrive together; one burst needs one set of follow-ups.
    followUpTimers.forEach(clearTimeout);
    refreshEffects();
    followUpTimers = [setTimeout(refreshEffects, 50), setTimeout(refreshEffects, 250)];
  };

  ['focus', 'blur', 'show', 'restore', 'enter-full-screen', 'leave-full-screen'].forEach(
    (eventName) => {
      targetWindow.on(eventName, scheduleRefresh);
    }
  );
}

function applyDesktopPinWindowEffects(targetWindow, currentConfig) {
  // Desktop pins intentionally keep native acrylic/vibrancy disabled so the
  // rounded CSS shape does not reveal a square backdrop during refreshes.
  applyWindowEffectsToWindow(targetWindow, currentConfig, false);
}

function getDesktopPinBounds(entityId, existingBounds = null, options = {}) {
  const fallbackIndex = pinWindowIds().length;
  return clampDesktopPinBounds(existingBounds || {}, entityId, fallbackIndex, null, options);
}

function applyDesktopPinDesktopBehavior(targetWindow) {
  if (!targetWindow || targetWindow.isDestroyed()) return;

  try {
    targetWindow.setAlwaysOnTop(
      getDesktopPinDomain(targetWindow.__desktopPinEntityId) === 'camera' ||
        isStripId(targetWindow.__desktopPinEntityId)
    );
  } catch (error) {
    log.warn('Failed to set always-on-top for desktop pin window:', error.message);
  }
}

function buildRoundedRectShape(width, height, radius = DESKTOP_PIN_WINDOW_CORNER_RADIUS) {
  const safeWidth = Math.max(1, Math.floor(Number(width) || 0));
  const safeHeight = Math.max(1, Math.floor(Number(height) || 0));
  const safeRadius = Math.max(
    0,
    Math.min(Math.floor(radius), Math.floor(safeWidth / 2), Math.floor(safeHeight / 2))
  );

  if (safeRadius <= 0) {
    return [{ x: 0, y: 0, width: safeWidth, height: safeHeight }];
  }

  const rects = [];
  for (let y = 0; y < safeHeight; y += 1) {
    const topDistance = y;
    const bottomDistance = safeHeight - 1 - y;
    let inset = 0;

    if (topDistance < safeRadius) {
      const dy = safeRadius - topDistance - 1;
      inset = Math.max(
        inset,
        Math.ceil(safeRadius - Math.sqrt(Math.max(0, safeRadius * safeRadius - dy * dy)))
      );
    }

    if (bottomDistance < safeRadius) {
      const dy = safeRadius - bottomDistance - 1;
      inset = Math.max(
        inset,
        Math.ceil(safeRadius - Math.sqrt(Math.max(0, safeRadius * safeRadius - dy * dy)))
      );
    }

    const rowWidth = Math.max(1, safeWidth - inset * 2);
    rects.push({ x: inset, y, width: rowWidth, height: 1 });
  }

  return rects;
}

function applyDesktopPinWindowShape(targetWindow, bounds = null) {
  if (!targetWindow || targetWindow.isDestroyed() || typeof targetWindow.setShape !== 'function')
    return;
  // A transparent window is rounded by the page's own clip-path, which is antialiased. This region
  // has hard 1 px steps, so on top of that it only adds a jagged edge. An opaque window (the Linux
  // default at full opacity) has nothing else to round its corners. On X11 with no compositing
  // manager a transparent pin's corners are drawn black, and nothing the app can read says whether
  // one runs, so that case keeps the clean edge and the README points those users to 100% opacity,
  // which makes the pins opaque and brings this region back.
  if (targetWindow.__desktopPinTransparent) return;

  const nextBounds = bounds || targetWindow.getBounds();
  // The page zooms with "Text and control size", and so does its corner radius.
  const shape = buildRoundedRectShape(
    nextBounds.width,
    nextBounds.height,
    Math.round(DESKTOP_PIN_WINDOW_CORNER_RADIUS * normalizeDesktopPinScale(config?.ui?.scale))
  );

  try {
    targetWindow.setShape(shape);
  } catch (error) {
    log.warn('Failed to apply rounded shape to desktop pin window:', error.message);
  }
}

let latestHaConnectionState = 'connecting';

function sendDesktopPinUpdate(entityId, extra = {}) {
  const window = desktopPinWindows.get(entityId);
  if (!window || window.isDestroyed()) return;
  window.webContents.send('desktop-pin-update', {
    entityId,
    entity: latestEntityStates.get(entityId) || null,
    ...stripSnapshot(config?.desktopStrips?.[entityId], latestEntityStates),
    unitSystem: latestHaUnitSystem,
    hasSnapshot: hasPublishedHaSnapshot,
    pinBounds: savedPinBounds(entityId) || null,
    supportsWindowPositioning: !usesCompositorOwnedPlacement,
    config: {
      ...createDesktopPinRendererConfig(config),
      desktopAppearance: omarchyThemeWatcher?.get() || null,
      desktopCapabilities: {
        layerMode: isLayerShellChildProcess,
        canDrag: isLayerShellChildProcess && isHyprland(),
        nativeGlassSupported: NATIVE_GLASS_SUPPORTED,
      },
    },
    connection: createDesktopPinConnectionState(config, {
      secureStoragePending: hasDeferredSecureConfigWork(),
      runtimeState: latestHaConnectionState,
    }),
    editMode: desktopPinEditMode,
    ...extra,
  });
}

function broadcastDesktopPinConfigUpdate() {
  desktopPinWindows.forEach((_window, entityId) => {
    sendDesktopPinUpdate(entityId, { type: 'config' });
  });
}

/**
 * Keep a window out of the taskbar and the Alt-Tab list on X11 (and XWayland). Electron makes the
 * request when the window is created, before it is mapped, and window managers only act on the
 * request for a mapped window, so KWin and GNOME listed the widget and every pin anyway. Asking
 * again once the window is shown is what takes effect. Native Wayland has no such request.
 */
function keepOutOfTaskbarWhenShown(targetWindow) {
  if (process.platform !== 'linux' || usesCompositorOwnedPlacement) return;
  targetWindow.on('show', () => {
    if (targetWindow.isDestroyed()) return;
    // A widget minimized because no tray could hold it must stay reachable from the switcher.
    if (targetWindow === mainWindow && minimizedWithoutTrayHost) return;
    targetWindow.setSkipTaskbar(true);
  });
}

function focusMainWindow({ keepElevated = false } = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    return { focused: false };
  }

  // A one-off raise: it clears full-screen windows the same way the popup hotkey does,
  // then settles back to the user's always-on-top preference.
  popupWindowPresenter.showAboveFullScreen(mainWindow, { keepElevated });

  return { focused: mainWindow.isFocused() };
}

/**
 * Show the widget from the tray, going through the same raise the popup hotkey uses so it
 * cannot open behind a full-screen window either.
 */
function showMainWindowFromTray() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      // Restore the configured size before showing; a hide can leave a stale size behind.
      mainWindow.setSize(
        config.windowSize?.width || DEFAULT_WINDOW_SIZE.width,
        config.windowSize?.height || DEFAULT_WINDOW_SIZE.height
      );
    } catch (error) {
      log.warn('Failed to restore window size before showing:', error.message);
    }
  }
  // A desktop-layer widget settles back under tiled windows, where a one-off raise is only
  // a flash, so an explicit show keeps it raised until toggled back or focus moves away.
  return focusMainWindow({ keepElevated: isLayerShellChildProcess });
}

/**
 * Raise a desktop-layer widget that has just started. The helper cannot move its surface until
 * Electron has mapped it, which happens around the first focus, well after the page loads; a
 * raise sent before then is lost. Raise on that focus, or after a fallback delay without one.
 */
function raiseLayerWidgetOnceMapped() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const targetWindow = mainWindow;
  let fallback = null;
  const raise = () => {
    clearTimeout(fallback);
    targetWindow.removeListener('focus', raise);
    if (targetWindow === mainWindow && !targetWindow.isDestroyed()) showMainWindowFromTray();
  };
  targetWindow.once('focus', raise);
  fallback = setTimeout(raise, LAYER_STARTUP_RAISE_FALLBACK_MS);
}

/**
 * Tray click and `--toggle` on a desktop layer. The widget there is always mapped, normally
 * under tiled windows, so being visible says nothing about whether the user can see it: raise
 * it above them, and lower it back on the next press, as the popup shortcut does.
 */
function toggleRaisedLayerWidget(now = Date.now()) {
  const releasedByBlur =
    layerBlurReleasedAt !== null && now - layerBlurReleasedAt < LAYER_BLUR_TOGGLE_GRACE_MS;
  layerBlurReleasedAt = null;
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    if (popupWindowPresenter.isElevated()) {
      popupWindowPresenter.releaseElevation(mainWindow);
      return;
    }
    if (releasedByBlur) return;
  }
  showMainWindowFromTray();
}

/** Hide the widget to the tray, ending any raise still in flight. */
function hideMainWindowToTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  // A hide that arrives before the first frame (a second `--hide` launch) is the user's answer.
  mainWindowReveal.cancel();
  return popupWindowPresenter.hidePopup(mainWindow);
}

// How many callers have asked the widget to let other windows cover it for now.
let alwaysOnTopSuspensions = 0;
let previewAlwaysOnTop = null;

/** Whether the main window should sit above other windows right now. */
function wantsAlwaysOnTop() {
  return (previewAlwaysOnTop ?? !!config?.alwaysOnTop) && alwaysOnTopSuspensions === 0;
}

// Only Settings owns the preview. Closing or reloading it goes back to the current saved value,
// including changes made through the menu bar while the form was open.
function setAlwaysOnTopPreview(value) {
  if (isLayerShellChildProcess || previewAlwaysOnTop === value) return;
  previewAlwaysOnTop = value;
  applyAlwaysOnTopPreference();
}

/**
 * Lets other windows cover the widget until the returned function is called, without touching the
 * "Always on top" setting. A browser sign-in asks for this: the page the person has to answer
 * opens in the browser, and a widget held above every window sits on top of it.
 */
function suspendAlwaysOnTop() {
  // A window that refuses the change is logged and left: the sign-in this stands aside for, and
  // the count of who is waiting, matter more than the level.
  const settle = () => {
    try {
      applyAlwaysOnTopPreference();
    } catch (error) {
      log.warn('Failed to change always-on-top around a browser sign-in:', error.message);
    }
  };
  alwaysOnTopSuspensions += 1;
  settle();
  let resumed = false;
  return () => {
    if (resumed) return;
    resumed = true;
    alwaysOnTopSuspensions -= 1;
    settle();
  };
}

/**
 * Push the user's always-on-top preference onto the main window.
 *
 * A popup normally holds its level until it hides. On macOS, turning off Always on top must
 * also end that temporary raise, including its pending timers and full-screen Spaces access.
 */
function applyAlwaysOnTopPreference() {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const onTop = wantsAlwaysOnTop();
  if (popupWindowPresenter.isElevated()) {
    if (process.platform === 'darwin' && !onTop) {
      return popupWindowPresenter.releaseElevation(mainWindow);
    }
    return false;
  }
  mainWindow.setAlwaysOnTop(onTop);
  popupWindowPresenter.syncWorkspaceVisibility(mainWindow);
  return true;
}

const { createPinWindowsController } = require('./src/main/pin-windows.cjs');
const {
  closeDesktopPinWindow,
  setDesktopPinEditMode,
  endDesktopPinEditModeFromMainProcess,
  updateDesktopPinBounds,
  nudgeDesktopPin,
  desktopPinSnapEnabled,
  syncDesktopPinWindowsWithConfig,
} = createPinWindowsController({
  PRELOAD_SCRIPT_PATH,
  isLayerShellChildProcess,
  hardenRendererNavigation,
  getDesktopPinWindowTitle,
  usesCompositorOwnedPlacement,
  get mainWindow() {
    return mainWindow;
  },
  get config() {
    return config;
  },
  get isQuitting() {
    return isQuitting;
  },
  configStore,
  runBackgroundConfigMutation,
  layerShellRaiser,
  layerPositions,
  get layerDrag() {
    return layerDrag;
  },
  getLayerPlacementMonitor,
  placeLayerWindow,
  desktopPinWindows,
  pinWindowIds,
  savedPinBounds,
  setSavedPinBounds,
  desktopPinContentMinBounds,
  latestEntityStates,
  get hasPublishedHaSnapshot() {
    return hasPublishedHaSnapshot;
  },
  set hasPublishedHaSnapshot(value) {
    hasPublishedHaSnapshot = value;
  },
  get desktopPinSnapshotRequestedAt() {
    return desktopPinSnapshotRequestedAt;
  },
  set desktopPinSnapshotRequestedAt(value) {
    desktopPinSnapshotRequestedAt = value;
  },
  get desktopPinEditMode() {
    return desktopPinEditMode;
  },
  set desktopPinEditMode(value) {
    desktopPinEditMode = value;
  },
  trayQuickActions,
  getWindowTransparencyOptions,
  applyWindowOpacity,
  mainT,
  isPlainObject,
  forwardDesktopPinActionToMainWindow,
  clampDesktopPinBounds,
  getDesktopPinWorkArea,
  getDesktopPinWindowBounds,
  getDesktopPinBoundsFromWindow,
  applyDesktopPinBoundsToWindow,
  desktopPinWindowIsPlaced,
  applyDesktopPinBoundsToWindowIfMoved,
  desktopPinsToHighlight,
  wireWindowEffectsRefresh,
  applyDesktopPinWindowEffects,
  getDesktopPinBounds,
  applyDesktopPinDesktopBehavior,
  applyDesktopPinWindowShape,
  sendDesktopPinUpdate,
  keepOutOfTaskbarWhenShown,
  pushConfigToRenderer,
  runPostSaveSideEffect,
  get rendererRecovery() {
    return rendererRecovery;
  },
  appRoot: __dirname,
});

function applyMainWindowSettingSideEffects(previousConfig, nextConfig, displayChoiceState) {
  if (JSON.stringify(previousConfig?.windowDisplay) !== JSON.stringify(nextConfig?.windowDisplay)) {
    applyPreferredWindowDisplay(displayChoiceState);
    refreshTrayMenu();
  }
  // Config mutations stage values before disk writes finish. Activate this
  // preference only through the post-save path, including profile-sync pulls.
  appliedHideOnBlur = nextConfig?.hideOnBlur === true;
  if (
    previousConfig?.ui?.theme !== nextConfig?.ui?.theme ||
    !!previousConfig?.ui?.followOmarchy !== !!nextConfig?.ui?.followOmarchy
  ) {
    applyNativeThemeSource();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      if (previousConfig?.alwaysOnTop !== nextConfig?.alwaysOnTop) {
        applyAlwaysOnTopPreference();
        refreshTrayMenu();
      }
    } catch (error) {
      log.warn('Failed to apply always-on-top update from sync:', error.message);
    }

    if (previousConfig?.frostedGlass !== nextConfig?.frostedGlass) {
      applyFrostedGlass();
    }

    if (previousConfig?.ui?.scale !== nextConfig?.ui?.scale) {
      try {
        const minimumSize = getMainWindowMinimumSizeForConfig(nextConfig);
        mainWindow.setMinimumSize(minimumSize.width, minimumSize.height);
      } catch (error) {
        log.warn('Failed to update the main window minimum size:', error.message);
      }
    }

    try {
      if (
        previousConfig?.opacity !== nextConfig?.opacity ||
        previousConfig?.frostedGlass !== nextConfig?.frostedGlass ||
        !!previousConfig?.ui?.opaquePanels !== !!nextConfig?.ui?.opaquePanels
      ) {
        applyWindowOpacity(mainWindow, nextConfig.opacity, nextConfig);
      }
    } catch (error) {
      log.warn('Failed to apply opacity update from sync:', error.message);
    }
  }

  desktopPinWindows.forEach((window) => {
    if (!window || window.isDestroyed()) return;
    try {
      applyWindowOpacity(window, nextConfig?.opacity, nextConfig);
    } catch (error) {
      log.warn('Failed to update desktop pin opacity:', error.message);
    }

    if (previousConfig?.frostedGlass !== nextConfig?.frostedGlass) {
      applyDesktopPinWindowEffects(window, nextConfig);
    }
  });
}

function configSectionChanged(previousValue, nextValue) {
  return JSON.stringify(previousValue ?? null) !== JSON.stringify(nextValue ?? null);
}

async function applyRuntimeConfigSideEffects(previousConfig, nextConfig, source = 'config update') {
  const entityHotkeysChanged = configSectionChanged(
    previousConfig?.globalHotkeys,
    nextConfig?.globalHotkeys
  );
  const popupHotkeyChanged =
    previousConfig?.popupHotkey !== nextConfig?.popupHotkey ||
    previousConfig?.popupHotkeyHideOnRelease !== nextConfig?.popupHotkeyHideOnRelease ||
    previousConfig?.popupHotkeyToggleMode !== nextConfig?.popupHotkeyToggleMode;
  const failures = [];

  try {
    if (usesPortalGlobalShortcuts && (entityHotkeysChanged || popupHotkeyChanged)) {
      await ensurePortalShortcutsBackendInitialized();
    }
    if (hotkeysController.portalShortcutsActive && (entityHotkeysChanged || popupHotkeyChanged)) {
      const result = await syncPortalShortcuts({ immediate: true });
      if (!result.success) {
        failures.push(`portal shortcuts: ${result.error || 'activation failed'}`);
      }
    } else {
      if (entityHotkeysChanged) {
        const result = await Promise.resolve(registerGlobalHotkeys());
        if (result?.success === false) {
          failures.push(`entity hotkeys: ${result.error || 'activation failed'}`);
        }
      }
      if (popupHotkeyChanged) {
        const result = await Promise.resolve(registerPopupHotkey());
        if (result?.success === false) {
          failures.push(`popup hotkey: ${result.error || 'activation failed'}`);
        }
      }
    }
  } catch (error) {
    failures.push(`hotkey runtime: ${error?.message || String(error)}`);
  }

  if (configSectionChanged(previousConfig?.entityAlerts, nextConfig?.entityAlerts)) {
    try {
      setupEntityAlerts();
    } catch (error) {
      failures.push(`entity alerts: ${error?.message || String(error)}`);
    }
  }

  if (failures.length) {
    throw new Error(`Failed to refresh runtime state after ${source}: ${failures.join('; ')}`);
  }
}

function pushConfigToRenderer(extra = {}) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('config-updated', {
    ...sanitizeConfigForRenderer(config),
    ...(isPlainObject(extra) ? extra : {}),
  });
}

const pcSensors = createPcSensors({ onChange: notifyDesktopCompanionStateChanged });
const pcPresenceMonitor = createPcPresenceMonitor({
  powerMonitor,
  onChange: () => notifyDesktopCompanionStateChanged(),
  log,
});

function syncPcPresenceMonitorWithConfig() {
  const enabled = config?.ui?.reportPcPresence === true || config?.ui?.mobileAppEnabled === true;
  const includeMediaDevices =
    config?.ui?.mobileAppEnabled === true
      ? config.ui.mobileAppMediaDevices === true
      : enabled && config?.ui?.reportPcMediaDevices === true;
  const mediaChanged = pcPresenceMonitor.setMediaDevicesEnabled(includeMediaDevices);
  const enabledChanged = pcPresenceMonitor.setEnabled(enabled);
  if (pcSensors.configure(config?.ui) || enabledChanged || mediaChanged) {
    notifyDesktopCompanionStateChanged();
  }
}

function getDesktopCompanionState() {
  const state = {
    visible: !!mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible(),
    current_page:
      typeof config?.activeTabId === 'string' && config.activeTabId.trim()
        ? config.activeTabId.trim().slice(0, 128)
        : 'default',
  };
  // The window size drives tile wrapping, so Home Assistant's preview needs it
  // to reproduce the layout faithfully.
  const bounds =
    mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : config?.windowSize || {};
  if (Number.isInteger(bounds?.width) && bounds.width > 0 && Number.isInteger(bounds?.height)) {
    state.window_width = Math.max(100, Math.min(bounds.width, 10000));
    state.window_height = Math.max(100, Math.min(bounds.height, 10000));
  }
  const haProfile = config?.haProfile;
  if (typeof haProfile?.activeProfileId === 'string' && haProfile.activeProfileId.trim()) {
    state.active_profile_id = haProfile.activeProfileId.trim().slice(0, 64);
    if (Number.isInteger(haProfile.revision) && haProfile.revision >= 0) {
      state.profile_revision = haProfile.revision;
    }
  }
  if (config?.ui?.reportPcPresence === true && config.ui.mobileAppEnabled !== true) {
    const presence = pcPresenceMonitor.getSnapshot();
    if (presence) Object.assign(state, presence);
  }
  Object.assign(state, pcSensors.snapshot(config?.ui));
  return state;
}

function notifyDesktopCompanionStateChanged() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('desktop-companion-state-changed', getDesktopCompanionState());
}

function getDesktopCompanionRegistration() {
  const desktopId = config?.desktopCompanion?.desktopId || '';
  if (!desktopId) return null;
  const platformNames = {
    darwin: 'macOS',
    linux: 'Linux',
    win32: 'Windows',
  };
  const capabilities = ['visibility', 'switch_page', 'apply_profile'];
  if (config?.ui?.reportPcPresence === true && config.ui.mobileAppEnabled !== true) {
    capabilities.push('pc_presence');
  }
  capabilities.push('show_popup', ...optionalCapabilities(config?.ui));
  return {
    desktop_id: desktopId,
    name: `HA Desktop Widget (${platformNames[process.platform] || 'Desktop'})`,
    platform: process.platform,
    architecture: process.arch,
    app_version: app.getVersion(),
    capabilities,
  };
}

function ensureDesktopCompanionIdentity() {
  config.desktopCompanion =
    config.desktopCompanion && typeof config.desktopCompanion === 'object'
      ? config.desktopCompanion
      : {};
  if (!config.desktopCompanion.desktopId) {
    config.desktopCompanion.desktopId = nodeCrypto.randomUUID();
  }
  return config.desktopCompanion.desktopId;
}

/**
 * Selects and returns an appropriate tray icon image for the current platform (see
 * src/tray-icon.cjs for what that is on each).
 *
 * Searches common resource locations (including packaged resources when available) for the icon
 * artwork, and returns a generated placeholder image if none is found.
 * @returns {Electron.NativeImage} The resolved tray icon image.
 */
function resolveTrayIcon() {
  log.debug('Resolving tray icon');
  const searchRoots = [path.join(__dirname, 'build'), __dirname];

  if (app && app.isPackaged) {
    const resourcesPath = process.resourcesPath;
    if (resourcesPath) {
      searchRoots.push(resourcesPath);
      searchRoots.push(path.join(resourcesPath, 'build'));
      searchRoots.push(path.join(resourcesPath, '..', 'app.asar.unpacked', 'build'));
    }
  }

  let scaleFactor = 1;
  try {
    scaleFactor = electronScreen.getPrimaryDisplay()?.scaleFactor || 1;
  } catch (error) {
    log.debug('Could not read the display scale for the tray icon:', error.message);
  }
  const icon = loadTrayIcon({ searchRoots, nativeImage, scaleFactor, log });
  if (icon) return icon;

  log.info('Tray icon not found. Using generated fallback icon.');
  const fallbackSize = getTrayIconSizeForPlatform(process.platform);
  return nativeImage
    .createFromDataURL(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAA4AAAAPCAYAAADJViUEAAAAGElEQVQ4T2NkwAT/Gf4zjIGBoRAjGAgjGAgADt4C24gldLoAAAAASUVORK5CYII='
    )
    .resize({ width: fallbackSize, height: fallbackSize });
}

/**
 * Remove deprecated config keys from an object in place.
 * @param {Object} target
 * @returns {Object} The same object reference after pruning.
 */
function pruneConfig(target) {
  if (!target || typeof target !== 'object') return target;
  if (Object.prototype.hasOwnProperty.call(target, 'updateInterval')) {
    delete target.updateInterval;
  }
  if (Object.prototype.hasOwnProperty.call(target, 'filters')) {
    delete target.filters;
  }
  delete target.serverRegistry;
  delete target.secureStoragePending;
  delete target.desktopCapabilities;
  delete target.desktopAppearance;
  delete target.omarchyBarEntities;
  delete target.configRevision;
  delete target.configRecovery;
  delete target.persistenceWarnings;
  delete target.runtimeWarnings;
  return target;
}

function isPlaceholderOrEmptyToken(token) {
  return !token || token === HOME_ASSISTANT_TOKEN_PLACEHOLDER;
}

// A reason that speaks of an encrypted token on disk, with no token there at all, was written when
// a token could not be saved (builds before 'not_persisted' wrote 'encryption_unavailable' then).
// Unlocking a keyring and restarting would bring nothing back, so the reason says what happened.
function reconcileTokenResetReason(target) {
  if (
    TOKEN_RESET_RECOVERY_REASONS.has(target?.tokenResetReason) &&
    target.homeAssistant?.authMethod !== 'oauth' &&
    !target.homeAssistant?.tokenEncrypted &&
    isPlaceholderOrEmptyToken(target.homeAssistant?.token)
  ) {
    target.tokenResetReason = 'not_persisted';
  }
  return target;
}

// Whether the renderer having seen a reason is enough to forget it. A keyring reason comes back at
// the next start from the encrypted token on disk, if that still cannot be read. 'not_persisted'
// would not: no token is on disk, so it is the only record that this setup lost its token rather
// than never had one, and without it the next start opens Welcome over the dashboard. It stays
// until a token is saved (update-config drops it then).
function isAcknowledgeableTokenResetReason(reason) {
  return TOKEN_RESET_RECOVERY_REASONS.has(reason) && reason !== 'not_persisted';
}

function hasRecoveryTokenBackup() {
  return !!preservedEncryptedTokenForRecovery;
}

function shouldPreserveRecoveryTokenForSave(configToSave) {
  if (!hasRecoveryTokenBackup()) return false;
  return isPlaceholderOrEmptyToken(configToSave?.homeAssistant?.token);
}

function quarantineCorruptConfig(configPath) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const quarantinePath = path.join(path.dirname(configPath), `config.corrupt.${timestamp}.json`);

  try {
    fs.renameSync(configPath, quarantinePath);
    log.error(`Invalid config moved aside for recovery: ${quarantinePath}`);
    return { success: true, path: quarantinePath };
  } catch (error) {
    log.error('Failed to preserve invalid config for recovery:', error);
    return { success: false, error: error?.message || String(error) };
  }
}

/**
 * Moves a damaged config.json aside and, when a backup parses, puts that backup in its place: on
 * disk at once, because a crash before the first save would otherwise find no config.json and open
 * the first-run wizard. A restore sets the notice the renderer shows; starting over is left to the
 * caller, which knows the defaults.
 *
 * @param {string} configPath The damaged config.json.
 * @returns {{recovery: {success: boolean, path?: string, error?: string},
 *   restored: {path: string, config: Object}|null}} Where the damaged file went, and the backup
 *   restored from, or null when none parses or the damaged file could not be moved.
 */
function recoverDamagedConfig(configPath) {
  const recovery = quarantineCorruptConfig(configPath);
  const restored = recovery.success ? findRestorableConfigBackup(path.dirname(configPath)) : null;
  if (!restored) return { recovery, restored };
  log.warn('Restored the config from a backup:', restored.path);
  try {
    // A copy keeps the backup's private mode.
    fs.copyFileSync(restored.path, configPath);
  } catch (copyError) {
    log.warn('Restored config could not be written yet:', copyError?.message || copyError);
  }
  configRecoveryNotice = {
    recovered: true,
    damagedConfigPath: recovery.path,
    restoredFrom: restored.path,
    error: '',
  };
  return { recovery, restored };
}

/**
 * Load the application's configuration into the in-memory `config` variable.
 *
 * Loads user configuration from the userData config.json, merges it with sensible defaults,
 * and performs necessary migrations and persistence. Specifically:
 * - Merges persisted values with defaults for window, UI, hotkeys, and alerts.
 * - If a token is stored as encrypted, attempts to decrypt it for runtime use; if decryption
 *   is unavailable or fails, preserves the encrypted token on disk and sets a placeholder
 *   in memory with a migration reason recorded.
 * - If a plaintext token from a pre-encryption version is detected, attempts to migrate it
 *   to encrypted storage (creating a backup before migration); if encryption is unavailable
 *   or encryption fails, records migration info and preserves plaintext as configured.
 * - If no user config exists, attempts to migrate a legacy config from the app directory,
 *   ensures the userData directory exists, and saves the initial config.
 *
 * Side effects:
 * - Mutates the module-level `config` variable.
 * - May save through the config store and call `backupConfig()` to persist changes or backups.
 * - Logs migration and error information.
 */
function loadConfig(options = {}) {
  log.debug('Loading configuration');
  configRecoveryNotice = null;
  // Set when the file on disk could not be read safely: the store then refuses every write, which
  // would replace the user's config with defaults.
  let writeBlockedReason = '';
  // Every config this load settles on becomes the store's.
  const adoptConfig = (next) => {
    config = configStore.load(next, { writeBlockedReason });
  };
  const deferSecureStorage = !!options.deferSecureStorage;
  const userDataDir = serverDirectory;
  const configPath = path.join(userDataDir, CONFIG_FILE_NAME);
  preservedEncryptedTokenForRecovery = null;
  deferredHomeAssistantTokenDecryptPending = false;
  deferredPlaintextTokenMigrationPending = false;

  // Default configuration
  const defaultConfig = {
    windowPosition: { x: 100, y: 100 },
    windowDisplay: null,
    windowSize: { ...DEFAULT_WINDOW_SIZE },
    // Every setting the settings field registry gives a default to: the look, the layout, alerts
    // and hotkeys.
    ...settingsFields.defaultSettings(),
    homeAssistant: {
      // Home Assistant OS 2026.8+ fresh installs use the standard HTTP port by default.
      // Existing saved URLs, including legacy :8123 installs, are merged over this value.
      url: '',
      fallbackUrl: '',
      token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
      authMethod: 'token',
    },
    desktopCompanion: {
      desktopId: '',
    },
    haProfile: {
      activeProfileId: '',
      revision: 0,
      appliedAt: '',
    },
    updates: {
      allowPrerelease: false,
      anonymousUsagePing: false,
    },
    popupHotkey: '', // Global hotkey to temporarily bring window to front while held
    popupHotkeyHideOnRelease: false, // Hide window when popup hotkey is released (instead of just restoring z-order)
    popupHotkeyToggleMode: false, // Press once to show, press again to hide (instead of hold)
    // wl_output name (e.g. "DP-1") the layer-shell surface should appear on;
    // '' lets the compositor choose. Only meaningful on tiling Wayland
    // compositors — a layer surface cannot be dragged between monitors, so
    // this is set from the tray's monitor submenu and applied via relaunch.
    layerShellOutputName: '',
    profileSync: profileSyncEngine.defaultSettings(),
  };

  try {
    if (fs.existsSync(configPath)) {
      let userConfig;
      let serializedConfig;
      try {
        serializedConfig = fs.readFileSync(configPath, 'utf8');
      } catch (error) {
        writeBlockedReason = mainT('The existing config could not be read safely: {{error}}', {
          error: error?.message || String(error),
        });
        configRecoveryNotice = {
          recovered: false,
          damagedConfigPath: '',
          error: writeBlockedReason,
        };
        throw error;
      }
      // Set when config.json is damaged: where it was moved aside, and the backup it was restored
      // from, if one parses.
      let recovery = null;
      let restored = null;
      try {
        userConfig = JSON.parse(serializedConfig);
        if (!isPlainObject(userConfig)) {
          throw new SyntaxError('Configuration root must be a JSON object');
        }
      } catch (error) {
        log.error('Configuration could not be parsed:', error.message);
        ({ recovery, restored } = recoverDamagedConfig(configPath));
        if (restored) userConfig = restored.config;
      }
      if (recovery && !restored) {
        // No backup parses, so the widget starts over. These defaults must not become this run's
        // backup in place of whatever config.backup.json still holds.
        configBackupSettledThisRun = true;
        adoptConfig(defaultConfig);
        pruneConfig(config);
        ensureDateTimeFormatConfigDefaults(config);
        profileSyncEngine.normalizeSettings(config);
        ensureUpdateConfigDefaults(config);
        ensureHaProfileConfigDefaults(config);
        ensureFollowOmarchyDefault(config);
        normalizeDesktopPinsConfig(config);
        normalizeTrayEntitiesConfigInPlace(config);

        if (recovery.success) {
          const persisted = configStore.flushSync({ shutdown: false, origin: 'startup' });
          configRecoveryNotice = {
            recovered: persisted.success,
            damagedConfigPath: recovery.path,
            error: persisted.success ? '' : persisted.error,
          };
        } else {
          writeBlockedReason = mainT(
            'The existing config is invalid and could not be moved aside: {{error}}',
            { error: recovery.error }
          );
          adoptConfig(config);
          configRecoveryNotice = {
            recovered: false,
            damagedConfigPath: '',
            error: writeBlockedReason,
          };
        }

        profileSyncEngine.configLoaded();
        return;
      }
      adoptConfig({
        ...defaultConfig,
        ...userConfig,
        homeAssistant: { ...defaultConfig.homeAssistant, ...(userConfig.homeAssistant || {}) },
        desktopCompanion: {
          ...defaultConfig.desktopCompanion,
          ...(userConfig.desktopCompanion || {}),
        },
        haProfile: { ...defaultConfig.haProfile, ...(userConfig.haProfile || {}) },
        globalHotkeys: { ...defaultConfig.globalHotkeys, ...(userConfig.globalHotkeys || {}) },
        entityAlerts: { ...defaultConfig.entityAlerts, ...(userConfig.entityAlerts || {}) },
        ui: { ...defaultConfig.ui, ...(userConfig.ui || {}) },
        profileSync: { ...defaultConfig.profileSync, ...(userConfig.profileSync || {}) },
        updates: { ...defaultConfig.updates, ...(userConfig.updates || {}) },
      });
      normalizeDesktopPinsConfig(config);
      normalizeWindowGeometryConfig(config);
      normalizeTrayEntitiesConfigInPlace(config);
      pruneConfig(config);
      if (typeof config.ui?.language !== 'string' || !config.ui.language.trim()) {
        config.ui.language = 'auto';
      }
      ensureDateTimeFormatConfigDefaults(config, {
        migrateLegacyClock: !Object.prototype.hasOwnProperty.call(
          userConfig.ui || {},
          'timeFormat'
        ),
      });
      profileSyncEngine.normalizeSettings(config);
      ensureUpdateConfigDefaults(config);
      ensureHaProfileConfigDefaults(config);
      ensureFollowOmarchyDefault(config);

      // OAuth access tokens are short-lived runtime state. Ignore any stale copy
      // that an earlier development build may have put in config.json.
      if (config.homeAssistant?.authMethod === 'oauth') {
        config.homeAssistant.token = HOME_ASSISTANT_TOKEN_PLACEHOLDER;
        config.homeAssistant.tokenEncrypted = false;
        config.homeAssistant.oauthStatus = 'restoring';
        delete config.homeAssistant.oauthAuthorizationId;
        delete config.tokenResetReason;
      } else if (config.homeAssistant?.tokenEncrypted && config.homeAssistant?.token) {
        if (deferSecureStorage) {
          preservedEncryptedTokenForRecovery = config.homeAssistant.token;
          config.homeAssistant.token = HOME_ASSISTANT_TOKEN_PLACEHOLDER;
          deferredHomeAssistantTokenDecryptPending = true;
        } else {
          // Token is marked as encrypted, decrypt it
          log.debug('Attempting to decrypt stored token...');
          try {
            log.debug('Checking if encryption is available...');
            const encryptionAvailable = safeStorage.isEncryptionAvailable();
            log.debug(`Encryption available: ${encryptionAvailable}`);

            if (encryptionAvailable) {
              log.debug('Decrypting token...');
              const encryptedBuffer = Buffer.from(config.homeAssistant.token, 'base64');
              config.homeAssistant.token = safeStorage.decryptString(encryptedBuffer);
              preservedEncryptedTokenForRecovery = null;
              log.info('Token decrypted successfully');
            } else {
              // Encryption not available - preserve encrypted token on disk but set in-memory token to default
              log.warn(
                'Encryption not available on this system. Encrypted token cannot be decrypted.'
              );
              log.warn(
                'Token preserved on disk. User must re-enter token or use on a system with encryption support.'
              );
              preservedEncryptedTokenForRecovery = config.homeAssistant.token;
              config.homeAssistant.token = HOME_ASSISTANT_TOKEN_PLACEHOLDER; // In-memory default for UI
              config.tokenResetReason = 'encryption_unavailable';
              // Don't save config here - this preserves the encrypted token on disk as a backup
              log.info(
                'Encrypted token preserved in config file. If encryption becomes available, it can be decrypted.'
              );
            }
          } catch (error) {
            // Decryption failed - token may be corrupted or encryption API failed
            log.error('Exception during token decryption:', error);
            log.warn('Encrypted token preserved on disk. User must re-enter token.');
            preservedEncryptedTokenForRecovery = config.homeAssistant.token;
            config.homeAssistant.token = HOME_ASSISTANT_TOKEN_PLACEHOLDER; // In-memory default for UI
            config.tokenResetReason = 'decryption_failed';
            // Don't save config here - this preserves the encrypted token on disk
            log.info('Encrypted token preserved in config file for recovery attempts.');
          }
        }
      } else if (
        config.homeAssistant?.token &&
        config.homeAssistant.token !== HOME_ASSISTANT_TOKEN_PLACEHOLDER &&
        !config.homeAssistant?.tokenEncrypted
      ) {
        if (deferSecureStorage) {
          deferredPlaintextTokenMigrationPending = true;
        } else {
          // Migration: existing plaintext token from pre-encryption version
          log.info(
            'Detected plaintext token from pre-encryption version - attempting migration...'
          );

          // Create backup before migration
          backupConfig();

          try {
            log.debug('Checking if encryption is available for migration...');
            const encryptionAvailable = safeStorage.isEncryptionAvailable();
            log.debug(`Encryption available for migration: ${encryptionAvailable}`);

            if (encryptionAvailable) {
              log.info('Migrating plaintext token to encrypted storage...');
              try {
                config.homeAssistant.tokenEncrypted = true;
                config.migrationInfo = {
                  version: app.getVersion(),
                  date: new Date().toISOString(),
                  tokenEncrypted: true,
                };
                log.debug('Saving encrypted config...');
                // encodeConfigForSave owns encryption. Keeping plaintext
                // in memory here avoids encrypting the already-encrypted base64
                // a second time when the snapshot is built.
                const migrationSave = configStore.save({ origin: 'startup' });
                if (
                  !migrationSave.success ||
                  migrationSave.persistenceWarnings?.some(
                    (warning) => warning.code === 'home_assistant_token_not_persisted'
                  )
                ) {
                  throw new Error(migrationSave.error || 'Token encryption failed');
                }
                log.info('Token migration complete - token is now encrypted at rest');
              } catch (error) {
                log.error('Exception during token encryption:', error);
                log.warn(
                  'Token encryption failed; token will stay in memory for this session and be omitted from saved config'
                );
                // Keep the in-memory token for this session and set a flag to prevent retry.
                config.homeAssistant.tokenEncrypted = false;
                config.migrationInfo = {
                  version: app.getVersion(),
                  date: new Date().toISOString(),
                  tokenEncrypted: false,
                  reason: 'encryption_failed',
                };
                configStore.save({ origin: 'startup' }); // Persist the flag without writing the plaintext token.
                log.info('Token omitted from saved config until it can be re-entered or encrypted');
              }
            } else {
              log.info(
                'Encryption not available; token will stay in memory for this session and be omitted from saved config'
              );
              // Keep the in-memory token for this session and set a flag to prevent retry.
              config.homeAssistant.tokenEncrypted = false;
              config.migrationInfo = {
                version: app.getVersion(),
                date: new Date().toISOString(),
                tokenEncrypted: false,
                reason: 'encryption_unavailable',
              };
              configStore.save({ origin: 'startup' }); // Persist the flag without writing the plaintext token.
              log.info('Token omitted from saved config until it can be re-entered or encrypted');
            }
          } catch (error) {
            // Catch any unexpected errors during migration check
            log.error('Unexpected error during migration check:', error);
            log.warn(
              'Migration aborted; token will stay in memory for this session and be omitted from saved config'
            );
            config.homeAssistant.tokenEncrypted = false;
            config.migrationInfo = {
              version: app.getVersion(),
              date: new Date().toISOString(),
              tokenEncrypted: false,
              reason: 'migration_error',
            };
            configStore.save({ origin: 'startup' });
          }
        }
      }
      if (withdrawChoiceOffLinux(config, process.platform)) {
        log.info('Keep sign-in without a keyring is for Linux only; the choice is withdrawn');
      }
      // No keyring is asked here: the file is plain, and only read when this setup chose it.
      if (adoptUnprotectedToken(config, unprotectedSignIn, isPlaceholderOrEmptyToken)) {
        log.info('Using the access token kept without a keyring');
      }
      reconcileTokenResetReason(config);
    } else {
      // Migrate legacy config if present in app directory
      const legacyPath = path.join(__dirname, CONFIG_FILE_NAME);
      let migrated = false;
      if (serverRegistry.isOriginal && fs.existsSync(legacyPath)) {
        try {
          const legacyConfig = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
          adoptConfig({ ...defaultConfig, ...legacyConfig });
          pruneConfig(config);
          ensureDateTimeFormatConfigDefaults(config, {
            migrateLegacyClock: !Object.prototype.hasOwnProperty.call(
              legacyConfig.ui || {},
              'timeFormat'
            ),
          });
          profileSyncEngine.normalizeSettings(config);
          ensureUpdateConfigDefaults(config);
          normalizeDesktopPinsConfig(config);
          normalizeTrayEntitiesConfigInPlace(config);
          migrated = true;
        } catch (error) {
          log.warn('Legacy config exists but could not be parsed, using defaults:', error.message);
          adoptConfig(defaultConfig);
        }
      } else {
        adoptConfig(defaultConfig);
        // Nobody has placed this window yet; createWindow() opens it in the middle of the screen.
        firstRunPlacementPending = true;
      }
      ensureDateTimeFormatConfigDefaults(config);
      profileSyncEngine.normalizeSettings(config);
      ensureUpdateConfigDefaults(config);
      ensureFollowOmarchyDefault(config);
      normalizeDesktopPinsConfig(config);
      normalizeTrayEntitiesConfigInPlace(config);
      // A config imported from before the option existed cannot have chosen to keep its sign-in
      // without a keyring, on any system: a flag found in it is dropped before the first save,
      // which would otherwise write the token to the unencrypted file on its word.
      if (config.homeAssistant) delete config.homeAssistant.keepSignInWithoutKeyring;
      // Ensure directory exists and persist
      fs.mkdirSync(userDataDir, { recursive: true });
      configStore.save({ origin: 'startup' });
      if (migrated) {
        log.info('Migrated legacy config.json to userData.');
      }
    }
  } catch (error) {
    log.error('Error loading config:', error);
    if (!writeBlockedReason && fs.existsSync(configPath)) {
      writeBlockedReason = mainT('The existing config could not be normalized safely: {{error}}', {
        error: error?.message || String(error),
      });
      configRecoveryNotice = {
        recovered: false,
        damagedConfigPath: '',
        error: writeBlockedReason,
      };
    }
    adoptConfig(defaultConfig);
    pruneConfig(config);
    ensureDateTimeFormatConfigDefaults(config);
    profileSyncEngine.normalizeSettings(config);
    ensureUpdateConfigDefaults(config);
    ensureFollowOmarchyDefault(config);
    normalizeDesktopPinsConfig(config);
    normalizeTrayEntitiesConfigInPlace(config);
  }

  profileSyncEngine.configLoaded({ deferPassphrase: deferSecureStorage });
}

function enableDevelopmentClimateDemo() {
  if (!IS_CLIMATE_DEMO_MODE) return;

  replaceConfigContents(config, {
    ...config,
    homeAssistant: {
      url: '',
      token: HOME_ASSISTANT_TOKEN_PLACEHOLDER,
    },
    favoriteEntities: ['climate.demo_air_conditioner'],
    customTabs: [],
    activeTabId: '',
    desktopPins: {},
    desktopStrips: {},
    trayEntities: {},
    globalHotkeys: { enabled: false, hotkeys: {} },
    entityAlerts: { enabled: false, alerts: {} },
    profileSync: { ...profileSyncEngine.defaultSettings(), enabled: false },
  });
}

function resolveDeferredSecureConfig(options = {}) {
  if (deferredSecureConfigResolutionInProgress) return false;
  const notifyRenderer = !!options.notifyRenderer;
  const hasDeferredWork = hasDeferredSecureConfigWork();
  if (!hasDeferredWork) return false;

  deferredSecureConfigResolutionInProgress = true;
  let changed = false;

  try {
    if (deferredHomeAssistantTokenDecryptPending) {
      deferredHomeAssistantTokenDecryptPending = false;
      const encryptedToken = preservedEncryptedTokenForRecovery;
      if (encryptedToken) {
        try {
          if (safeStorage.isEncryptionAvailable()) {
            const encryptedBuffer = Buffer.from(encryptedToken, 'base64');
            config.homeAssistant = config.homeAssistant || {};
            config.homeAssistant.token = safeStorage.decryptString(encryptedBuffer);
            config.homeAssistant.tokenEncrypted = true;
            preservedEncryptedTokenForRecovery = null;
            changed = true;
            log.info('Token decrypted after initial window startup');
          } else {
            log.warn(
              'Encryption not available on this system. Encrypted token cannot be decrypted.'
            );
            config.homeAssistant = config.homeAssistant || {};
            config.homeAssistant.token = HOME_ASSISTANT_TOKEN_PLACEHOLDER;
            config.tokenResetReason = 'encryption_unavailable';
            changed = true;
          }
        } catch (error) {
          log.error('Exception during deferred token decryption:', error);
          config.homeAssistant = config.homeAssistant || {};
          config.homeAssistant.token = HOME_ASSISTANT_TOKEN_PLACEHOLDER;
          config.tokenResetReason = 'decryption_failed';
          changed = true;
        }
      }
    }

    if (deferredPlaintextTokenMigrationPending) {
      deferredPlaintextTokenMigrationPending = false;
      if (
        config.homeAssistant?.token &&
        config.homeAssistant.token !== HOME_ASSISTANT_TOKEN_PLACEHOLDER &&
        !config.homeAssistant?.tokenEncrypted
      ) {
        log.info('Detected plaintext token after startup - attempting migration...');
        backupConfig();

        try {
          if (safeStorage.isEncryptionAvailable()) {
            try {
              config.homeAssistant.tokenEncrypted = true;
              config.migrationInfo = {
                version: app.getVersion(),
                date: new Date().toISOString(),
                tokenEncrypted: true,
              };
              // Snapshot construction performs the one and only encryption,
              // while the runtime value remains plaintext.
              const migrationSave = configStore.save({ origin: 'local' });
              if (
                !migrationSave.success ||
                migrationSave.persistenceWarnings?.some(
                  (warning) => warning.code === 'home_assistant_token_not_persisted'
                )
              ) {
                throw new Error(migrationSave.error || 'Token encryption failed');
              }
              changed = true;
              log.info('Deferred token migration complete - token is now encrypted at rest');
            } catch (error) {
              log.error('Exception during deferred token encryption:', error);
              config.homeAssistant.tokenEncrypted = false;
              config.migrationInfo = {
                version: app.getVersion(),
                date: new Date().toISOString(),
                tokenEncrypted: false,
                reason: 'encryption_failed',
              };
              configStore.save({ origin: 'local' });
              changed = true;
            }
          } else {
            config.homeAssistant.tokenEncrypted = false;
            config.migrationInfo = {
              version: app.getVersion(),
              date: new Date().toISOString(),
              tokenEncrypted: false,
              reason: 'encryption_unavailable',
            };
            configStore.save({ origin: 'local' });
            changed = true;
          }
        } catch (error) {
          log.error('Unexpected error during deferred token migration:', error);
          config.homeAssistant.tokenEncrypted = false;
          config.migrationInfo = {
            version: app.getVersion(),
            date: new Date().toISOString(),
            tokenEncrypted: false,
            reason: 'migration_error',
          };
          configStore.save({ origin: 'local' });
          changed = true;
        }
      }
    }

    if (profileSyncEngine.unlockDeferredPassphrase()) {
      changed = true;
    }

    if (changed && notifyRenderer) {
      pushConfigToRenderer();
      broadcastDesktopPinConfigUpdate();
      profileSyncEngine.emitStatus();
    }

    return changed;
  } finally {
    deferredSecureConfigResolutionInProgress = false;
  }
}

const { createConfigBackupsController } = require('./src/main/config-backups.cjs');
const { backupConfig, ensureConfigBackupBeforeFirstWrite, findRestorableConfigBackup } =
  createConfigBackupsController({
    serverDirectory,
    get configBackupSettledThisRun() {
      return configBackupSettledThisRun;
    },
    set configBackupSettledThisRun(value) {
      configBackupSettledThisRun = value;
    },
    HOME_ASSISTANT_TOKEN_PLACEHOLDER,
    isPlainObject,
  });

/**
 * Turn the config into the text the config store writes to config.json, securing the Home Assistant token.
 *
 * If `homeAssistant.token` is present and not the placeholder value, this function attempts to encrypt the token
 * using Electron's `safeStorage`; on successful encryption the token is stored as a base64 string and
 * `homeAssistant.tokenEncrypted` is set to `true`. If encryption is unavailable or fails, the token is omitted from
 * the saved config, which records `tokenResetReason` 'not_persisted' for the next start.
 * The in-memory config remains unchanged with the token kept in plaintext for runtime use. Encryption errors are
 * logged and reported as persistence warnings rather than thrown.
 */
function encodeConfigForSave(currentConfig) {
  ensureConfigBackupBeforeFirstWrite('pre-save');
  const mustSealToken = tokenMustBeSealedBySave;
  tokenMustBeSealedBySave = false;

  // Create a copy for saving with encrypted token
  const configToSave = JSON.parse(JSON.stringify(currentConfig));
  pruneConfig(configToSave);
  const usesOAuth = configToSave.homeAssistant?.authMethod === 'oauth';
  const preserveRecoveryToken = !usesOAuth && shouldPreserveRecoveryTokenForSave(configToSave);
  const persistenceWarnings = [];

  if (usesOAuth) {
    delete configToSave.homeAssistant.token;
    delete configToSave.homeAssistant.tokenEncrypted;
    delete configToSave.homeAssistant.oauthExpiresAt;
    delete configToSave.homeAssistant.oauthLastError;
    delete configToSave.homeAssistant.oauthLastErrorCode;
    delete configToSave.homeAssistant.oauthAuthorizationId;
    delete configToSave.tokenResetReason;
  }

  if (preserveRecoveryToken) {
    configToSave.homeAssistant = configToSave.homeAssistant || {};
    configToSave.homeAssistant.token = preservedEncryptedTokenForRecovery;
    configToSave.homeAssistant.tokenEncrypted = true;
  }

  // The token in memory keeps working for this session, so only the file says it is missing: the
  // next start reads that and asks for the token again. It is 'not_persisted', not
  // 'encryption_unavailable', because no encrypted token is kept that unlocking a keyring and
  // restarting could bring back.
  let tokenKeptUnprotected = false;
  const omitTokenFromSavedConfig = (warning, error = null) => {
    // The save that withdraws the choice to keep the sign-in without a keyring: it seals the
    // token or it is not made, so config.json never loses the choice while the token is unsealed.
    if (mustSealToken) throw error || new Error(warning);
    configToSave.homeAssistant = configToSave.homeAssistant || {};
    const unsealedToken = configToSave.homeAssistant.token;
    delete configToSave.homeAssistant.token;
    configToSave.homeAssistant.tokenEncrypted = false;
    // A setup that chose to keep its sign-in without a keyring: the token goes to the Unprotected
    // sign-in, never to config.json, and the next start reads it from there. Nothing is missing,
    // so the file gives no reason and nobody is warned.
    try {
      tokenKeptUnprotected = keepTokenUnprotected(currentConfig, unsealedToken, unprotectedSignIn);
    } catch (keepError) {
      log.warn('Could not keep the token in the unprotected sign-in file:', keepError);
    }
    if (tokenKeptUnprotected) {
      delete configToSave.tokenResetReason;
      return;
    }
    configToSave.tokenResetReason = 'not_persisted';
    if (!persistenceWarnings.some((entry) => entry.code === 'home_assistant_token_not_persisted')) {
      persistenceWarnings.push({
        code: 'home_assistant_token_not_persisted',
        error: error?.message || '',
      });
    }
    if (error) {
      log.warn(warning, error);
    } else {
      log.warn(warning);
    }
  };

  // Encrypt token before saving
  // Note: Token is always stored as plaintext in memory (even if decrypted from encrypted storage)
  if (
    !usesOAuth &&
    configToSave.homeAssistant?.token &&
    configToSave.homeAssistant.token !== HOME_ASSISTANT_TOKEN_PLACEHOLDER
  ) {
    if (preserveRecoveryToken) {
      log.debug('Preserving encrypted recovery token for storage');
    } else if (safeStorage.isEncryptionAvailable()) {
      try {
        const plainToken = configToSave.homeAssistant.token;
        const encryptedBuffer = safeStorage.encryptString(plainToken);
        configToSave.homeAssistant.token = encryptedBuffer.toString('base64');
        configToSave.homeAssistant.tokenEncrypted = true;
        log.debug('Token encrypted for storage');
      } catch (error) {
        omitTokenFromSavedConfig(
          'Failed to encrypt token; omitting it from saved config so it is not written in plaintext:',
          error
        );
      }
    } else {
      omitTokenFromSavedConfig(
        'Encryption not available; omitting token from saved config so it is not written in plaintext'
      );
    }
  }

  // A token kept in the Unprotected sign-in that is the sign-in no longer (removed, or replaced by
  // browser authorization) must not come back at the next start. One that is now sealed above
  // stays until that write is on disk (see settleUnprotectedSignIn).
  const tokenIsGone =
    usesOAuth ||
    (!preserveRecoveryToken && isPlaceholderOrEmptyToken(currentConfig.homeAssistant?.token));
  if (tokenIsGone && !tokenKeptUnprotected) {
    try {
      forgetUnprotectedToken(unprotectedSignIn);
    } catch (forgetError) {
      log.warn('Could not delete the unprotected sign-in file:', forgetError);
    }
  }

  emitConfigPersistenceWarnings(persistenceWarnings);
  return { text: JSON.stringify(configToSave, null, 2), persistenceWarnings };
}

// Set by settleUnprotectedSignIn for its one save, and read (and cleared) by the encoder: a token
// that cannot be sealed then fails the save instead of being left out of it.
let tokenMustBeSealedBySave = false;

// Encoding a snapshot changes the Unprotected sign-in: a token goes in, or one that is the sign-in
// no longer comes out. When the snapshot never reaches config.json the config goes back to what it
// was, and the file with it (a before-write hook of the config store).
function restoreUnprotectedSignInIfUnwritten() {
  const restore = rememberUnprotectedSignIn(unprotectedSignIn);
  return () => {
    try {
      restore();
    } catch (error) {
      log.warn('Could not put the unprotected sign-in file back after a failed save:', error);
    }
  };
}

function emitConfigPersistenceWarnings(warnings = []) {
  if (!Array.isArray(warnings) || warnings.length === 0) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const safeWarnings = warnings
    .filter((warning) => warning && typeof warning.code === 'string')
    .map((warning) => ({
      code: warning.code,
      error: typeof warning.error === 'string' ? warning.error : '',
    }));
  if (!safeWarnings.length) return;

  const signature = safeWarnings
    .map((warning) => warning.code)
    .sort()
    .join('|');
  const now = Date.now();
  if (
    signature === lastConfigPersistenceWarningSignature &&
    now - lastConfigPersistenceWarningAt < 30000
  ) {
    return;
  }
  lastConfigPersistenceWarningSignature = signature;
  lastConfigPersistenceWarningAt = now;
  mainWindow.webContents.send('config-persistence-warning', safeWarnings);
}

async function runPostSaveSideEffect(runtimeWarnings, context, sideEffect) {
  try {
    return await sideEffect();
  } catch (error) {
    const message = error?.message || String(error);
    log.warn(`Failed to apply ${context} after configuration was saved:`, message);
    runtimeWarnings.push({
      code: 'runtime_side_effect_failed',
      context,
      error: message,
    });
    return null;
  }
}

// Config change effects. What each kind of config change sets off once it is on disk, in one
// place and one order: every change runs these effects in the order they are subscribed below,
// and its origin names the ones it needs. A failed effect becomes a runtime warning and the rest
// still run.
const CONFIG_CHANGE_EFFECTS = {
  // A Settings save: anything may have changed.
  settings: [
    'pcPresence',
    'syncPush',
    'syncSettings',
    'pcPresence',
    'windowSettings',
    'runtime',
    'language',
    'updateChannel',
    'pinWindows',
    'trayEntities',
    'renderer',
    'pinBroadcast',
    'syncStatus',
  ],
  'entity-replacement': [
    'syncPush',
    'runtime',
    'pinWindows',
    'trayEntities',
    'renderer',
    'pinBroadcast',
    'syncStatus',
  ],
  // A profile pulled from the sync file, which must not be pushed straight back, and a backup
  // restored over this device's profile. The update channel is not synced, so neither touches it.
  'profile-sync-pull': [
    'windowSettings',
    'runtime',
    'language',
    'pinWindows',
    'trayEntities',
    'renderer',
    'pinBroadcast',
  ],
  'profile-restore': [
    'syncPush',
    'windowSettings',
    'runtime',
    'language',
    'pinWindows',
    'trayEntities',
    'renderer',
    'pinBroadcast',
  ],
  'desktop-pins': ['syncPush', 'pinWindows', 'renderer', 'pinBroadcast'],
  // The pin's own window is moved by the caller, which knows the work area it was dragged on.
  'desktop-pin-bounds': ['syncPush', 'renderer'],
  'tray-entities': ['syncPush', 'trayEntities', 'renderer'],
  'home-assistant-auth': ['renderer', 'pinBroadcast'],
  // A setting only the main window shows, such as an acknowledged notice.
  'renderer-setting': ['syncPush', 'renderer'],
  // Sync's own bookkeeping, the desktop companion's id, startup migrations and the quit flush:
  // nothing beyond the write.
  'profile-sync': [],
  'desktop-companion': [],
  startup: [],
  shutdown: [],
  // Window geometry, hotkeys, alerts and the other single settings, whose callers apply them.
  local: ['syncPush'],
};

function getConfigChangeEffects(origin) {
  return CONFIG_CHANGE_EFFECTS[origin] || CONFIG_CHANGE_EFFECTS.local;
}

// The wording of the runtime warning, which names what the change was.
const CONFIG_CHANGE_RUNTIME_SOURCES = {
  settings: 'settings update',
  'entity-replacement': 'entity ID replacement',
  'profile-sync-pull': 'profile sync pull',
  'profile-restore': 'profile sync pull',
};

// Sync dirty-tracking: each write records whether the synced profile changed and stamps its edit
// time into the snapshot. A change waiting on its write pushes only once it is on disk (the
// syncPush effect); a save that only writes pushes straight away.
configStore.beforeWrite((_config, change) =>
  profileSyncEngine.trackConfigWrite(change, {
    pushes: getConfigChangeEffects(change.origin).includes('syncPush'),
  })
);

function subscribeConfigChangeEffect(effect, name, run) {
  configStore.subscribe((change) => {
    if (!getConfigChangeEffects(change.origin).includes(effect)) return undefined;
    return run(change);
  }, name);
}

// Hide Desktop Pins and Pause Hotkeys are greyed out while there is nothing to hide or pause, so the
// tray menu is rebuilt when that flips (a first pin, the last hotkey removed, a synced change).
let trayQuickActionAvailability = '';
configStore.subscribe(() => {
  const availability = `${hasConfiguredDesktopPins()}|${hasConfiguredGlobalHotkeys()}`;
  if (availability === trayQuickActionAvailability) return undefined;
  trayQuickActionAvailability = availability;
  refreshTrayMenu();
  return undefined;
}, 'tray quick actions');

subscribeConfigChangeEffect('syncPush', 'profile sync scheduling', (change) =>
  profileSyncEngine.pushAfterWrite(change)
);
subscribeConfigChangeEffect('syncSettings', 'profile sync settings', (change) =>
  profileSyncEngine.applySettingsChange(change)
);
subscribeConfigChangeEffect('windowSettings', 'main window settings', (change) =>
  applyMainWindowSettingSideEffects(change.previous, change.config, change.displayChoiceState)
);
subscribeConfigChangeEffect('runtime', 'runtime settings', (change) =>
  applyRuntimeConfigSideEffects(
    change.previous,
    change.config,
    CONFIG_CHANGE_RUNTIME_SOURCES[change.origin] || 'config update'
  )
);
subscribeConfigChangeEffect('language', 'tray language', (change) => {
  if (change.previous?.ui?.language === change.config?.ui?.language) return;
  try {
    if (tray) createTray();
  } finally {
    omarchyBarPublisher?.update();
  }
});
subscribeConfigChangeEffect('updateChannel', 'update channel', (change) => {
  if (change.previous?.updates?.allowPrerelease === change.config?.updates?.allowPrerelease) {
    return undefined;
  }
  return autoUpdaterInstance ? configureAutoUpdaterChannel(autoUpdaterInstance) : undefined;
});
subscribeConfigChangeEffect('pinWindows', 'desktop pin windows', (change) =>
  syncDesktopPinWindowsWithConfig({ focusEntityId: change.focusEntityId })
);
subscribeConfigChangeEffect('trayEntities', 'tray entity icons', () =>
  syncTrayEntitiesWithConfig()
);
subscribeConfigChangeEffect('renderer', 'renderer config broadcast', (change) =>
  pushConfigToRenderer({
    persistenceWarnings: change.persistenceWarnings,
    runtimeWarnings: change.runtimeWarnings,
  })
);
subscribeConfigChangeEffect('pinBroadcast', 'desktop pin config broadcast', () =>
  broadcastDesktopPinConfigUpdate()
);
subscribeConfigChangeEffect('syncStatus', 'profile sync status broadcast', () =>
  profileSyncEngine.emitStatus()
);
subscribeConfigChangeEffect('pcPresence', 'PC presence monitor', ({ previous }) => {
  if (
    previous?.ui?.mobileAppEnabled !== config.ui?.mobileAppEnabled ||
    previous?.homeAssistant?.url !== config.homeAssistant?.url ||
    previous?.ui?.mobileAppMediaDevices !== config.ui?.mobileAppMediaDevices
  ) {
    mobileApp.reset();
  }
  syncPcPresenceMonitorWithConfig();
});
// End of config change effects.

function setupProfileSyncWakeTriggers() {
  try {
    // Suspend stops the interval timer from firing on time, so the profile is
    // usually stale by the time the machine comes back.
    // Home Assistant turning down the credentials outlasts a sleep: the widget waits for the user
    // (Retry, or new credentials), so pins and the tray keep saying why instead of "connecting".
    powerMonitor.on('suspend', () => {
      if (latestHaConnectionState !== 'auth-failed') invalidateHaConnectionState('disconnected');
    });
    powerMonitor.on('resume', () => {
      profileSyncEngine.requestSync('resume');
      // Each rejected login counts as a failed attempt in Home Assistant, which can ban the
      // address, so a wake does not try the rejected credentials (or a token refreshed from them)
      // again. The renderer holds its own reconnects back the same way.
      if (latestHaConnectionState === 'auth-failed') return;
      invalidateHaConnectionState('connecting');
      const requestReconnect = () => {
        // An expired authorization (also one the refresh below just found revoked) waits for
        // the user to reconnect; a reconnect could only fail on the placeholder token.
        if (
          config?.homeAssistant?.authMethod === 'oauth' &&
          config.homeAssistant.oauthStatus === 'reauth_required'
        ) {
          return;
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('tray-entities-refresh-needed', { reconnect: true });
        }
      };
      if (!isHomeAssistantOAuthSessionStale()) {
        // An expired authorization waits for the user to reconnect; there is nothing to refresh.
        if (
          config?.homeAssistant?.authMethod === 'oauth' &&
          config.homeAssistant.oauthStatus !== 'reauth_required' &&
          config.homeAssistant.oauthExpiresAt
        ) {
          scheduleHomeAssistantOAuthRefresh(config.homeAssistant.oauthExpiresAt);
        }
        requestReconnect();
        return;
      }
      // Reconnecting with the expired token would only be rejected; refresh first.
      void refreshHomeAssistantOAuthSession()
        .catch((error) => {
          log.warn('Home Assistant OAuth refresh after resume failed:', error?.message || error);
        })
        .finally(requestReconnect);
    });
  } catch (error) {
    log.warn('Could not subscribe to power resume events:', error?.message || error);
  }
}

// Timers do not run while the machine sleeps, so after a long suspend the access token can have
// expired while its refresh is still scheduled for later.
function isHomeAssistantOAuthSessionStale(now = Date.now()) {
  const homeAssistant = config?.homeAssistant;
  if (homeAssistant?.authMethod !== 'oauth' || homeAssistant.oauthStatus === 'reauth_required') {
    return false;
  }
  const expiresAt = Number(homeAssistant.oauthExpiresAt || 0);
  return !expiresAt || expiresAt - now <= HOME_ASSISTANT_OAUTH_REFRESH_SKEW_MS;
}

/**
 * Apply or remove platform-appropriate frosted glass effects to the main window.
 *
 * Applies Windows acrylic (Windows 11 22H2 and later) or macOS vibrancy/visual-effect state and ensures the window background is transparent.
 * If `override` is provided, its value determines whether effects are enabled; otherwise the function uses `config.frostedGlass`.
 * No-op if the main window is not available.
 * @param {boolean} [override] - When set, force enable (`true`) or disable (`false`) frosted glass effects.
 */
function applyFrostedGlass(override) {
  if (!mainWindow) return;
  applyWindowEffectsToWindow(mainWindow, config, override);
  applyHyprlandWidgetBlur(override);
}

// Chromium cannot blur the desktop behind a Linux window, so on Hyprland the compositor does it
// for the widget's own surface (src/hyprland-blur.cjs).
function applyHyprlandWidgetBlur(override) {
  if (process.platform !== 'linux' || !isHyprland()) return;
  const enabled = resolveFrostedGlassConfig(config, override);
  hyprlandBlur.applyWidgetBlur(enabled).then((accepted) => {
    if (accepted) return;
    log.debug('Hyprland did not accept the widget blur rule');
  });
}

/**
 * Point nativeTheme at the app's theme so the surfaces the renderer cannot style (context menus,
 * macOS select popups and vibrancy) match it. See resolveNativeThemeSource.
 */
// The OS's own light or dark setting, which the tray (a part of the OS shell) follows. Once the app
// pins nativeTheme.themeSource to Dark or Light, nativeTheme.shouldUseDarkColors and the renderer's
// prefers-color-scheme report the app's choice, not the OS's. Windows keeps the two apart and
// answers directly. Linux answers from nativeTheme while the source is still 'system', and from the
// desktop's settings portal (src/portal-color-scheme.cjs), which the pin does not override, once
// it is not. Without a portal the last answer from before the pin is all there is.
let lastSystemColorScheme = null;
let portalColorSchemeWatcher = null;

function getSystemColorScheme() {
  try {
    if (process.platform === 'win32') {
      return nativeTheme.shouldUseDarkColorsForSystemIntegratedUI ? 'dark' : 'light';
    }
    if (nativeTheme.themeSource === 'system') {
      lastSystemColorScheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    } else {
      lastSystemColorScheme = portalColorSchemeWatcher?.get() || lastSystemColorScheme;
    }
  } catch (error) {
    log.debug('Could not read the system color scheme:', error.message);
  }
  return lastSystemColorScheme;
}

/** Tell the renderer when the OS changes its scheme, so the tray's value icons are redrawn. */
function watchSystemColorScheme() {
  let announced = getSystemColorScheme();
  const announceIfChanged = () => {
    const current = getSystemColorScheme();
    if (current === announced) return;
    announced = current;
    pushConfigToRenderer();
  };
  nativeTheme?.on?.('updated', announceIfChanged);
  if (process.platform === 'linux') {
    portalColorSchemeWatcher = createPortalColorSchemeWatcher({
      log,
      onChange: announceIfChanged,
    });
    void portalColorSchemeWatcher.start();
  }
}

function applyNativeThemeSource() {
  const next = resolveNativeThemeSource(config, omarchyThemeWatcher?.get() || null);
  // Read before the source is pinned, while it still answers for the OS.
  getSystemColorScheme();
  try {
    if (nativeTheme && nativeTheme.themeSource !== next) nativeTheme.themeSource = next;
  } catch (error) {
    log.warn('Failed to set native theme source:', error.message);
  }
}

/**
 * Create and configure the application's main BrowserWindow.
 *
 * Creates the primary transparent window, applies visual effects (frosted glass and safe opacity),
 * loads the renderer (index.html), and attaches runtime behavior: persisting window position/size,
 * hiding to tray on minimize, preventing quit on close (hides instead unless the app is quitting),
 * and opening DevTools when the process was started with --dev.
 *
 * The window is created with security-conscious webPreferences and respects configured options
 * such as always-on-top, resizability, and the configured icon. This function updates in-memory
 * configuration (e.g., clamped opacity) and saves it through the config store when position/size changes.
 */
function mainWindowMatchesSavedBounds(bounds) {
  const positionMatches =
    usesCompositorOwnedPlacement ||
    (config.windowPosition?.x === bounds.x && config.windowPosition?.y === bounds.y);
  return (
    positionMatches &&
    config.windowSize?.width === bounds.width &&
    config.windowSize?.height === bounds.height
  );
}

/**
 * A size no smaller than the main window's minimum at the current "Text and control size", for a
 * size about to be saved. Electron's minimum-size hint is all that holds a window to that
 * minimum, and some window managers ignore it, so this is what stops a too-small window from being
 * saved and then accepted on the next start. The minimum grows with the setting (480x540 at
 * 150%), so the unscaled 320x360 would let through a window only 213x240 CSS pixels wide. A
 * desktop-layer surface keeps the unscaled one, see getMainWindowMinimumSizeForConfig.
 */
function clampToMinimumWindowSize({ width, height }, targetConfig = config) {
  const minimum = getMainWindowMinimumSizeForConfig(targetConfig);
  return {
    width: Math.max(minimum.width, width),
    height: Math.max(minimum.height, height),
  };
}

/** Save the main window's position and size after the user moves or resizes it. */
function watchMainWindowBounds(targetWindow) {
  targetWindow.__lastObservedBounds = targetWindow.getBounds();
  const changeWin = () => {
    const previousBounds = targetWindow.__lastObservedBounds;
    const bounds = targetWindow.getBounds();
    const movedWithoutResizing =
      bounds.width === previousBounds.width &&
      bounds.height === previousBounds.height &&
      (bounds.x !== previousBounds.x || bounds.y !== previousBounds.y);
    targetWindow.__lastObservedBounds = bounds;
    // OS relocation must not overwrite the saved monitor. Explicit native user
    // intent is retained separately until the identity inventory is ready.
    if (config.windowDisplay && displayChangeTimer !== null) return;
    // A maximized or full-screen size is the window manager's, not a size the user chose.
    if (targetWindow.isMaximized?.() || targetWindow.isFullScreen?.()) return;
    // Linux reports programmatic moves too (restoring the saved position after a show,
    // resetting it, restoring the saved size). Landing on the saved bounds leaves nothing to
    // save, and drops any position still queued from a drag that ended back there.
    if (mainWindowMatchesSavedBounds(bounds)) {
      if (windowStateSaveTimer) clearTimeout(windowStateSaveTimer);
      windowStateSaveTimer = null;
      pendingWindowBounds = null;
      return;
    }
    // Top/left resize edges also move the origin. Only a position change at
    // the same size supersedes a monitor choice whose durable save is pending.
    if (movedWithoutResizing)
      targetWindow.__userMoveRevision = (targetWindow.__userMoveRevision || 0) + 1;
    pendingWindowBounds = bounds;
    const placementRevision = targetWindow.__displayPlacementRevision || 0;
    if (windowStateSaveTimer) {
      clearTimeout(windowStateSaveTimer);
    }
    windowStateSaveTimer = setTimeout(() => {
      windowStateSaveTimer = null;
      const boundsToPersist = pendingWindowBounds;
      if (!boundsToPersist) return;
      runBackgroundConfigMutation(() => {
        // Keep user geometry pending while its save waits in the mutation queue.
        // A monitor selection ahead of this save must still recognize a real resize.
        if (pendingWindowBounds === boundsToPersist) pendingWindowBounds = null;
        // Clearing a timer cannot cancel a mutation already waiting in the save queue.
        if (placementRevision !== (targetWindow.__displayPlacementRevision || 0)) return;
        const previousDisplayId = config.windowDisplay?.id;
        // Native Wayland compositors own placement and report coordinates that are not
        // stable app-controlled positions. Persisting those values during a resize makes
        // the next XWayland/X11 launch jump to compositor bookkeeping coordinates.
        if (!usesCompositorOwnedPlacement) {
          if (config.windowDisplay && displayChangeTimer === null) {
            config.windowDisplay = rememberWindowDisplayPosition(
              config,
              electronScreen,
              boundsToPersist
            );
          }
          config.windowPosition = { x: boundsToPersist.x, y: boundsToPersist.y };
        }
        config.windowSize = clampToMinimumWindowSize(boundsToPersist);
        configStore.save({ origin: 'local' });
        if (previousDisplayId !== config.windowDisplay?.id) {
          refreshTrayMenu();
          pushConfigToRenderer();
        }
      }, 'window bounds save');
    }, 400);
  };

  // A layer surface is placed by the app and moved through its own drag path, which saves
  // layerPositions when the drag ends; its bounds events are never user moves.
  if (isLayerShellChildProcess) return;
  if (process.platform === 'win32' || process.platform === 'darwin') {
    const rememberRecoveryBounds = (_event, bounds) => {
      if (displayChangeTimer !== null) targetWindow.__displayRecoveryUserBounds = { ...bounds };
    };
    // Native user-move intent survives a DPI transition that also changes size.
    // App-driven placement and dragging a resize edge do not emit will-move.
    targetWindow.on('will-move', (event, bounds) => {
      targetWindow.__userMoveRevision = (targetWindow.__userMoveRevision || 0) + 1;
      rememberRecoveryBounds(event, bounds);
    });
    targetWindow.on('will-resize', rememberRecoveryBounds);
  }
  onWindowBoundsChanged(targetWindow, {
    platform: process.platform,
    onMove: changeWin,
    onResize: changeWin,
  });
}

const DISPLAY_CHANGE_RECOVERY_DELAY_MS = 500;
let displayChangeTimer = null;
// Set by loadConfig() when there was no config yet, and used up by the first createWindow().
let firstRunPlacementPending = false;

/**
 * The work area of the monitor the user would expect the widget on: the primary one, since the
 * widget has nowhere better to go when its own monitor is not there.
 */
function getPrimaryWorkArea() {
  return electronScreen.getPrimaryDisplay()?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
}

/**
 * Where the widget goes when its monitor is gone (or the user resets it): 100 px in from the
 * primary monitor's corner, kept on that monitor. The size is only shrunk when it no longer fits.
 */
function getDefaultMainWindowBounds() {
  const workArea =
    findPreferredWindowDisplay(config, electronScreen)?.workArea || getPrimaryWorkArea();
  const minimum = getMainWindowMinimumSizeForConfig(config);
  const width = Math.max(minimum.width, Math.min(config.windowSize.width, workArea.width));
  const height = Math.max(minimum.height, Math.min(config.windowSize.height, workArea.height));
  // Held fully inside, not just partly: a reset that leaves part of the widget off the screen
  // (a window larger than a small laptop display) has not reset anything.
  return {
    x: Math.max(workArea.x, Math.min(workArea.x + 100, workArea.x + workArea.width - width)),
    y: Math.max(workArea.y, Math.min(workArea.y + 100, workArea.y + workArea.height - height)),
    width,
    height,
  };
}

/**
 * Bring the windows back onto a connected monitor after the set of monitors changed. Windows and
 * macOS move a visible window off a monitor that disappears, but not necessarily a hidden one,
 * and X11 leaves both where they were: a widget hidden on the external monitor would then show up
 * on no screen when the hotkey brings it back. Pins keep their saved position (the monitor may
 * return) and are only placed on screen, so a returning monitor gets them back.
 */
function recoverWindowsAfterDisplayChange() {
  const userBounds = mainWindow?.__displayRecoveryUserBounds;
  if (mainWindow) delete mainWindow.__displayRecoveryUserBounds;
  if (usesCompositorOwnedPlacement || isQuitting) return;
  if (
    mainWindow &&
    !mainWindow.isDestroyed() &&
    !mainWindow.isMaximized() &&
    !mainWindow.isFullScreen()
  ) {
    const bounds = mainWindow.getBounds();
    if (userBounds) {
      config.windowSize = clampToMinimumWindowSize(userBounds);
      if (config.windowDisplay) {
        config.windowDisplay = rememberWindowDisplayPosition(config, electronScreen, userBounds);
      }
      clearTimeout(windowStateSaveTimer);
      windowStateSaveTimer = null;
      pendingWindowBounds = null;
    }
    // Windows can resize the native window while crossing a DPI boundary. The saved
    // dimensions remain the user's intended size in logical pixels.
    const placementSize =
      userBounds || (config.windowDisplay && process.platform === 'win32')
        ? config.windowSize
        : bounds;
    if (config.windowDisplay) {
      mainWindow.__displayPlacementRevision = (mainWindow.__displayPlacementRevision || 0) + 1;
    }
    const position =
      (!userBounds &&
        config.windowDisplay &&
        resolveWindowDisplayPosition(config, electronScreen, placementSize)) ||
      clampPositionToWorkAreas(
        userBounds ? { ...userBounds, ...placementSize } : bounds,
        electronScreen.getAllDisplays().map((display) => display.workArea)
      );
    if (
      userBounds ||
      position.x !== bounds.x ||
      position.y !== bounds.y ||
      placementSize.width !== bounds.width ||
      placementSize.height !== bounds.height
    ) {
      log.info(
        `Display layout changed; moving the widget from ${bounds.x},${bounds.y} to ${position.x},${position.y}`
      );
      if (config.windowDisplay) config.windowPosition = position;
      moveMainWindowToPosition(position, placementSize);
      // A programmatic move is not always reported as one (Windows only reports a user's), so
      // save it here rather than counting on the bounds watcher.
      const targetWindow = mainWindow;
      const placementRevision = targetWindow.__displayPlacementRevision || 0;
      runBackgroundConfigMutation(() => {
        if (placementRevision !== (targetWindow.__displayPlacementRevision || 0)) return;
        config.windowPosition = { x: position.x, y: position.y };
        configStore.save({ origin: 'local' });
      }, 'window position recovery');
    }
  }
  desktopPinWindows.forEach((window, entityId) => {
    const saved = savedPinBounds(entityId);
    if (window && !window.isDestroyed() && saved) {
      applyDesktopPinBoundsToWindowIfMoved(window, entityId, saved);
    }
  });
}

function watchDisplayChanges() {
  ['display-added', 'display-removed', 'display-metrics-changed'].forEach((eventName) => {
    electronScreen.on(eventName, () => {
      if (process.platform === 'win32' || process.platform === 'darwin')
        invalidateDisplayIdentities();
      if (config.windowDisplay) {
        clearTimeout(windowStateSaveTimer);
        windowStateSaveTimer = null;
        pendingWindowBounds = null;
      }
      // Plugging in a dock reports several changes in a burst while the layout settles.
      clearTimeout(displayChangeTimer);
      displayChangeTimer = setTimeout(async () => {
        const timer = displayChangeTimer;
        if (process.platform === 'win32' || process.platform === 'darwin')
          await refreshDisplayIdentities();
        // Reconcile after any in-flight choice commits, retaining native user
        // intent while queued. A newer topology event invalidates this recovery.
        runBackgroundConfigMutation(() => {
          if (timer !== displayChangeTimer) return;
          displayChangeTimer = null;
          try {
            recoverWindowsAfterDisplayChange();
          } catch (error) {
            log.warn('Failed to recover windows after a display change:', error.message);
          }
          refreshTrayIconForDisplayScale();
          refreshTrayMenu();
          pushConfigToRenderer();
        }, 'display change recovery');
      }, DISPLAY_CHANGE_RECOVERY_DELAY_MS);
    });
  });
}

/**
 * The main window's minimum size for the current "Text and control size". A desktop-layer surface
 * is sized by the helper from the saved size, which is already held to the unscaled minimum, so it
 * keeps that one. At 150% such a surface can be as narrow as 213 CSS pixels, under the 320 the
 * layout is designed for: the header and Settings are cramped there but still reachable.
 */
function getMainWindowMinimumSizeForConfig(targetConfig) {
  return getMainWindowMinimumSize(isLayerShellChildProcess ? 1 : targetConfig?.ui?.scale);
}

function createWindow() {
  log.info('Creating main window');
  appliedHideOnBlur = config?.hideOnBlur === true;
  // Get the primary display's work area
  const primaryDisplay = electronScreen.getPrimaryDisplay();
  const { width: _width, height: _height } = primaryDisplay.workAreaSize;

  // Resolve icon path
  const iconPath = getAppIconPath(__dirname);
  const transparencyOptions = getWindowTransparencyOptions(config);

  // Create the browser window. On Linux it is transparent only when it has to be: a window opacity
  // below 100% (the default is 95%) or HA_WIDGET_LINUX_TRANSPARENT_WINDOW, since a transparent
  // Electron window costs the compositor a lot there. That needs a compositing manager; on a bare
  // X11 window manager the translucent surfaces blend against black, and the workaround is 100%
  // opacity or the opaque panels setting.
  const visualOptions = getMainWindowVisualOptions({
    platform: process.platform,
    frostedGlass: !!config.frostedGlass,
    nativeGlassSupported: NATIVE_GLASS_SUPPORTED,
    transparencyOptions,
  });
  const positionOptions = {};
  if (!usesCompositorOwnedPlacement) {
    // A saved position can point at a monitor that has since been unplugged, or at the empty
    // space between monitors in a multi-display layout, and a window opened there never
    // appears. Recover onto the nearest display instead of starting off-screen.
    const firstRunPlacement = firstRunPlacementPending;
    firstRunPlacementPending = false;
    // The very first window opens in the middle of the main screen, where the welcome steps are
    // read, rather than tucked into a corner nobody chose.
    const savedPosition = firstRunPlacement
      ? centerPositionInWorkArea(config.windowSize, getPrimaryWorkArea())
      : (config.windowDisplay && resolveWindowDisplayPosition(config, electronScreen)) ||
        config.windowPosition ||
        {};
    const placement = clampPositionToWorkAreas(
      {
        x: savedPosition.x,
        y: savedPosition.y,
        width: config.windowSize?.width,
        height: config.windowSize?.height,
      },
      electronScreen.getAllDisplays().map((display) => display.workArea)
    );
    if (placement.x !== savedPosition.x || placement.y !== savedPosition.y) {
      log.info(
        `Saved window position ${savedPosition.x},${savedPosition.y} is not on a connected display; opening at ${placement.x},${placement.y}`
      );
    }
    // The preferred display can resolve to a new origin even when no clamping was needed.
    // Use that position for both creation and the bounds watcher's saved-position comparison.
    config.windowPosition = { x: placement.x, y: placement.y };
    positionOptions.x = config.windowPosition.x;
    positionOptions.y = config.windowPosition.y;
    // Kept, so a first run that is closed before setup is finished opens in the same place again.
    if (firstRunPlacement) configStore.save({ origin: 'startup' });
  }

  const minimumSize = getMainWindowMinimumSizeForConfig(config);
  const windowOptions = {
    ...positionOptions,
    width: config.windowSize.width,
    height: config.windowSize.height,
    minWidth: minimumSize.width,
    minHeight: minimumSize.height,
    ...visualOptions,
    frame: false,
    // A frameless window still reports a title to the window manager, and a stable one is what
    // lets a user write a window rule that matches only this widget (see
    // docs/linux-wayland-notes.md for the KWin rule that keeps its position on Wayland).
    title: MAIN_WINDOW_TITLE,
    alwaysOnTop: wantsAlwaysOnTop(),
    skipTaskbar: true,
    resizable: true,
    // The header acts as a title bar, so a double-click there or a drag to a screen edge would
    // otherwise maximize the widget into a screen-sized slab and save that size as the user's.
    maximizable: false,
    fullscreenable: false,
    movable: true,
    icon: iconPath,
    // Held back until the page has painted the saved theme; see src/main-window-reveal.cjs. A
    // desktop-layer surface is mapped by its helper and raised by its own startup path, so it
    // keeps the immediate show.
    show: isLayerShellChildProcess,
    webPreferences: {
      preload: PRELOAD_SCRIPT_PATH,
      nodeIntegration: false, // Security: disabled, renderer uses bundled code
      contextIsolation: true, // Security: enabled, uses contextBridge for IPC
      webSecurity: true,
      // The app has no use for spell-check, so it is off on purpose in every window. The session's
      // own spell checker is turned off at startup as well; see src/spell-checker.cjs.
      spellcheck: false,
    },
  };

  mainWindow = new BrowserWindow(windowOptions);
  keepOutOfTaskbarWhenShown(mainWindow);
  popupWindowPresenter.syncWorkspaceVisibility(mainWindow);
  // A launch that was asked to stay hidden never shows; every other launch shows at ready-to-go.
  if (!isLayerShellChildProcess && initialLaunchAction !== 'hide') mainWindowReveal.hold();
  windowAutoHide.watchDevTools();
  hardenRendererNavigation(mainWindow);
  forwardRendererConsole(mainWindow.webContents, 'renderer');
  attachEditHandlers(mainWindow, Menu, process.platform, {
    suspendAutoHide: () => windowAutoHide.suspend(),
    translate: (key) => mainT(key),
  });

  // Transparent windows use renderer CSS surface opacity; opaque fallback
  // windows use native BrowserWindow opacity so the desktop shows through.
  const safeOpacity = applyWindowOpacity(mainWindow, config.opacity, config);
  config.opacity = safeOpacity; // Update config to safe value
  applyFrostedGlass();
  wireWindowEffectsRefresh(mainWindow, () => config, getPreviewFrostedGlassOverride);

  // index.html carries no <title>, so Chromium would name the window after the file and
  // window rules would have nothing stable to match. Desktop pins load the same file but
  // carry their own per-entity titles, so a rule for the widget cannot catch them and a
  // rule can single out one pin.
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
  });

  // A reload or renderer failure must not leave old readings looking live.
  mainWindow.webContents.on('did-start-loading', () => {
    externalDelivery.reset();
    invalidateHaConnectionState('connecting');
    setAlwaysOnTopPreview(null);
  });
  mainWindow.webContents.on('render-process-gone', () => {
    externalDelivery.reset();
    setHotkeyRecording(false);
    setAlwaysOnTopPreview(null);
    invalidateHaConnectionState('disconnected');
  });
  rendererRecovery.watchMainWindow(mainWindow.webContents);
  mainWindow.on('unresponsive', () => invalidateHaConnectionState('disconnected'));
  mainWindow.on('responsive', () => requestTrayEntityIconRefresh(true));
  // Load the index.html file
  mainWindow.loadFile('index.html');
  mainWindow.webContents.on('did-finish-load', () => {
    profileSyncEngine.emitStatus();
    refreshLayerPlacement();
    pushConfigToRenderer();
    if (initialLaunchAction === 'hide') mainWindow.hide();
    else if (initialLaunchRaise && isLayerShellChildProcess) raiseLayerWidgetOnceMapped();
    initialLaunchRaise = false;
    delete process.env.HA_WIDGET_LAUNCH_VISIBILITY;
    if (IS_SMOKE_TEST_MODE) {
      smokeTestRendererLoaded = true;
      maybeFinishSmokeTest();
    }
  });
  if (IS_SMOKE_TEST_MODE) {
    mainWindow.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
        if (isMainFrame === false) return;
        finishSmokeTest(
          false,
          `Renderer failed to load ${validatedUrl || 'index.html'} (${errorCode}: ${errorDescription})`
        );
      }
    );
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
      finishSmokeTest(
        false,
        `Renderer process exited during startup (${details?.reason || 'unknown reason'})`
      );
    });
    mainWindow.on('unresponsive', () => {
      finishSmokeTest(false, 'Renderer became unresponsive during startup');
    });
  }

  if (process.platform === 'win32' && !usesCompositorOwnedPlacement) {
    // Native construction can round the size repeatedly on fractional DPI displays.
    // Reapply the saved logical size before the window is revealed or its bounds watched.
    moveMainWindowToPosition(config.windowPosition, config.windowSize);
  }
  watchMainWindowBounds(mainWindow);

  // Hide to tray when minimizing
  mainWindow.on('minimize', (event) => {
    if (minimizedWithoutTrayHost) return;
    event.preventDefault();
    mainWindow.hide();
    announceStillRunning();
  });
  mainWindow.on('restore', () => {
    if (!minimizedWithoutTrayHost) return;
    minimizedWithoutTrayHost = false;
    mainWindow.setSkipTaskbar(true);
  });

  // Not reachable from the header any more, but a window manager shortcut (Meta+Up on KWin, a
  // tiling toggle) can still ask. The widget has no maximized layout, so undo it.
  mainWindow.on('maximize', () => {
    if (!mainWindow.isDestroyed()) mainWindow.unmaximize();
  });

  // Any hide (tray toggle, close to tray, minimize) ends a popup raise, so a later show
  // from the tray or menu does not inherit the above-full-screen z-order.
  mainWindow.on('hide', () => {
    // A recorder cannot hear keys while the window is away, so the hotkeys come back.
    setHotkeyRecording(false);
    // Whatever hid the window, the pins cannot stay in edit mode: nothing is left to end it.
    endDesktopPinEditModeFromMainProcess();
    windowAutoHide.handleHidden();
    popupWindowPresenter.handleWindowHidden(mainWindow);
    notifyDesktopCompanionStateChanged();
  });
  mainWindow.on('show', () => {
    windowAutoHide.prepareToShow();
    notifyDesktopCompanionStateChanged();
  });
  mainWindow.on('blur', () => {
    // The hotkeys work again in other apps; an open recorder asks again when it is focused.
    setHotkeyRecording(false);
    windowAutoHide.handleBlur();
    // On Hyprland a raised layer widget follows the pointer rather than focus; see
    // layerPointerRelease. Elsewhere, or where its position is unknown, it lowers now.
    if (
      isLayerShellChildProcess &&
      isHyprland() &&
      popupWindowPresenter.isElevated() &&
      layerPointerRelease.start()
    ) {
      return;
    }
    const released = popupWindowPresenter.handleWindowBlur(mainWindow);
    if (released && isLayerShellChildProcess) layerBlurReleasedAt = Date.now();
  });

  // Coming back to the widget is the moment a stale profile is most visible, and
  // the provider has usually finished replicating by then.
  mainWindow.on('focus', () => {
    layerPointerRelease.stop();
    windowAutoHide.handleFocus();
    profileSyncEngine.requestSync('focus');
  });
  // BrowserWindow may already be visible before these listeners are attached.
  windowAutoHide.prepareToShow();

  // Open DevTools in development mode
  if (IS_DEV_MODE) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  // Minimize to tray on close
  mainWindow.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      if (
        isLayerShellChildProcess &&
        isHyprland() &&
        layerActualMonitor &&
        !readHyprlandMonitors().some((monitor) => monitor.name === layerActualMonitor.name)
      ) {
        // A removed output closes its layer role. Keep the user's visibility
        // choice while the monitor recovery path replaces that role.
        layerOutputWasRemoved = true;
        refreshLayerPlacement();
        return;
      }
      mainWindow.hide();
      announceStillRunning();
    }
  });

  // Handle window closed (when quitting)
  mainWindow.on('closed', () => {
    mainWindowReveal.cancel();
    windowAutoHide.handleClosed();
    mainWindow = null;
  });
}

function moveMainWindowToPosition(position, size) {
  mainWindow.setPosition(position.x, position.y);
  if (process.platform === 'win32') {
    const actual = mainWindow.getBounds();
    // The first move can still use the source display's DPI. A second bounds update
    // uses the destination DPI; keep the dimensions captured before that first move.
    if (
      actual.x !== position.x ||
      actual.y !== position.y ||
      actual.width !== size.width ||
      actual.height !== size.height
    ) {
      mainWindow.setBounds({ ...position, width: size.width, height: size.height });
    }
  }
}

function getWindowDisplaySettings() {
  return getWindowDisplayState(config, electronScreen, !usesCompositorOwnedPlacement);
}

function getWindowDisplayChoicePatch(id) {
  if (usesCompositorOwnedPlacement) throw new Error('Display selection is managed by the desktop');
  const bounds = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : undefined;
  // Windows does not emit settled user events for app-driven placement. Refresh
  // the baseline before a choice so a prior DPI-rounded move is not a user resize.
  if (bounds) mainWindow.__lastObservedBounds = { ...bounds };
  if (bounds && process.platform === 'win32' && !pendingWindowBounds) {
    // Fractional DPI can round native bounds up by one DIP. Keep the intended size
    // across repeated selections, while a pending user resize takes precedence.
    for (const dimension of ['width', 'height']) {
      if (Math.abs(bounds[dimension] - config.windowSize[dimension]) <= 1) {
        bounds[dimension] = config.windowSize[dimension];
      }
    }
  }
  const patch = prepareWindowDisplayChoice(id, config, electronScreen, bounds);
  if (bounds) {
    patch.windowSize = clampToMinimumWindowSize(bounds);
    if (id === '') patch.windowPosition = { x: bounds.x, y: bounds.y };
  }
  return patch;
}

function applyPreferredWindowDisplay(displayChoiceState) {
  if (usesCompositorOwnedPlacement || !mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.__displayPlacementRevision = (mainWindow.__displayPlacementRevision || 0) + 1;
  const bounds = mainWindow.getBounds();
  // A drag after the choice supersedes its target and offset. A resize alone
  // retains the choice while supplying the latest dimensions.
  const userMoved =
    displayChoiceState && (mainWindow.__userMoveRevision || 0) !== displayChoiceState.moveRevision;
  // A Windows drag may still be in progress, before its settled bounds event.
  const recoveryBounds =
    displayChoiceState &&
    mainWindow.__displayRecoveryUserBounds !== displayChoiceState.recoveryBounds
      ? mainWindow.__displayRecoveryUserBounds
      : null;
  const userBounds = userMoved ? bounds : recoveryBounds || pendingWindowBounds;
  // The successful choice consumes older recovery intent and any newer input
  // reconciled here. A later topology recovery must not replay either snapshot.
  if (displayChoiceState) delete mainWindow.__displayRecoveryUserBounds;
  if (userBounds) {
    config.windowSize = clampToMinimumWindowSize(userBounds);
    if (userMoved) {
      config.windowDisplay = rememberWindowDisplayPosition(config, electronScreen, userBounds);
    }
  }
  const placementSize = process.platform === 'win32' ? config.windowSize : bounds;
  const position = resolveWindowDisplayPosition(config, electronScreen, placementSize);
  clearTimeout(windowStateSaveTimer);
  windowStateSaveTimer = null;
  pendingWindowBounds = null;
  if (position) {
    config.windowPosition = position;
    moveMainWindowToPosition(position, placementSize);
  } else if (userBounds) {
    config.windowPosition = { x: bounds.x, y: bounds.y };
  }
  if (userBounds) configStore.save({ origin: 'local' });
}

function applyWindowDisplayChoice(id) {
  return runSerializedConfigMutation(async () => {
    if (electronScreen.ensureDisplayIdentities) await electronScreen.ensureDisplayIdentities(id);
    const displayChoiceState = {
      moveRevision: mainWindow?.__userMoveRevision || 0,
      recoveryBounds: mainWindow?.__displayRecoveryUserBounds,
    };
    const patch = getWindowDisplayChoicePatch(id);
    const persistence = await configStore.apply((current) => ({ ...current, ...patch }), {
      origin: 'local',
    });
    if (!persistence.success) {
      refreshTrayMenu();
      log.warn('Failed to save display selection:', persistence.error);
      return;
    }
    applyPreferredWindowDisplay(displayChoiceState);
    refreshTrayMenu();
    pushConfigToRenderer();
  }).catch((error) => {
    refreshTrayMenu();
    log.warn('Failed to select display:', error.message);
  });
}

// Save the monitor choice ('' = compositor decides) and relaunch through a fresh
// helper so the layer surface is created on that wl_output. The restart happens
// outside the config-mutation lock: flushConfigForBoundedExit does its own config
// flushing and must not run under the same serialization.
function applyLayerShellMonitorChoice(outputName) {
  runSerializedConfigMutation(async () => {
    const previousValue = config.layerShellOutputName || '';
    if (previousValue === outputName) return false;
    config.layerShellOutputName = outputName;
    const persistence = await configStore.apply(null, { origin: 'local' });
    if (!persistence.success) {
      config.layerShellOutputName = previousValue;
      log.warn(`Failed to save layer-shell monitor choice: ${persistence.error}`);
      // The unchanged radio state must win over the click's optimistic toggle.
      createTray();
      return false;
    }
    log.info(`Layer-shell monitor choice saved: ${outputName || 'automatic'}; restarting`);
    return true;
  })
    .then((saved) => (saved ? restartApplication() : undefined))
    .catch((error) => {
      log.warn('Failed to apply layer-shell monitor choice:', error.message);
    });
}

const { createTrayController } = require('./src/main/tray.cjs');
const trayController = createTrayController({
  IS_ISOLATED_PROFILE,
  get trayHostWatch() {
    return trayHostWatch;
  },
  set trayHostWatch(value) {
    trayHostWatch = value;
  },
  get trayHostMissing() {
    return trayHostMissing;
  },
  set trayHostMissing(value) {
    trayHostMissing = value;
  },
  get omarchyBarPublisher() {
    return omarchyBarPublisher;
  },
  set omarchyBarPublisher(value) {
    omarchyBarPublisher = value;
  },
  omarchyBarTiles,
  omarchyBarIcons,
  get pendingOmarchyBarAction() {
    return pendingOmarchyBarAction;
  },
  set pendingOmarchyBarAction(value) {
    pendingOmarchyBarAction = value;
  },
  LIVE_TRAY_VALUES_ENABLED,
  IS_DEV_MODE,
  IS_SMOKE_TEST_MODE,
  IS_SOURCE_DEV_RUN,
  serverRegistry,
  isLayerShellChildProcess,
  layerShellPositionFilePath,
  APP_DISPLAY_NAME,
  usesCompositorOwnedPlacement,
  get mainWindow() {
    return mainWindow;
  },
  get tray() {
    return tray;
  },
  set tray(value) {
    tray = value;
  },
  trayEntityIcons,
  trayEntityTicker,
  get config() {
    return config;
  },
  get isQuitting() {
    return isQuitting;
  },
  set isQuitting(value) {
    isQuitting = value;
  },
  get smokeTestTrayReady() {
    return smokeTestTrayReady;
  },
  set smokeTestTrayReady(value) {
    smokeTestTrayReady = value;
  },
  configStore,
  runSerializedConfigMutation,
  layerShellRaiser,
  placeLayerWindow,
  get layerShellMonitors() {
    return layerShellMonitors;
  },
  refreshLayerShellMonitors,
  windowAutoHide,
  pinWindowIds,
  hasConfiguredDesktopPins,
  trayQuickActions,
  hasConfiguredGlobalHotkeys,
  mainT,
  maybeFinishSmokeTest,
  get latestHaConnectionState() {
    return latestHaConnectionState;
  },
  set latestHaConnectionState(value) {
    latestHaConnectionState = value;
  },
  sendDesktopPinUpdate,
  showMainWindowFromTray,
  toggleRaisedLayerWidget,
  hideMainWindowToTray,
  get previewAlwaysOnTop() {
    return previewAlwaysOnTop;
  },
  set previewAlwaysOnTop(value) {
    previewAlwaysOnTop = value;
  },
  applyAlwaysOnTopPreference,
  pushConfigToRenderer,
  resolveTrayIcon,
  clampToMinimumWindowSize,
  getDefaultMainWindowBounds,
  getWindowDisplaySettings,
  applyWindowDisplayChoice,
  applyLayerShellMonitorChoice,
  manageServer,
  restartApplication,
  runTrayUpdateCheck: () => runTrayUpdateCheck(),
  appRoot: __dirname,
});
const {
  getTrayEntityDisplayName,
  invalidateHaConnectionState,
  requestTrayEntityIconRefresh,
  destroyTrayEntityIcons,
  syncTrayEntitiesWithConfig,
  applyTrayEntityIconPayload,
  setTrayEntityInternal,
  protectAutoHideDuringMenu,
  getOmarchyBarEntities,
  startOmarchyBarIntegration,
  stopOmarchyBarIntegration,
  deliverPendingOmarchyBarAction,
  startTrayHostWatch,
  refreshTrayIconForDisplayScale,
  refreshTrayMenu,
  createTray,
} = trayController;

function schedulePostWindowStartupTasks() {
  if (postWindowStartupTasksScheduled) return;
  postWindowStartupTasksScheduled = true;

  setTimeout(() => {
    runBackgroundConfigMutation(async () => {
      resolveDeferredSecureConfig({ notifyRenderer: true });
      // Before the restore reads the authorization, so it reads it from where it now is.
      if (await settleUnprotectedSignIn()) pushConfigToRenderer();
      startHomeAssistantOAuthRestore();
    }, 'deferred secure config and OAuth resolution');

    try {
      syncDesktopPinWindowsWithConfig();
    } catch (error) {
      log.warn('Desktop pin startup sync failed:', error.message);
    }
    try {
      syncTrayEntitiesWithConfig();
    } catch (error) {
      log.warn('Tray entity startup sync failed:', error.message);
    }

    try {
      createTray();
    } catch (error) {
      log.warn('Tray startup initialization failed:', error.message);
      finishSmokeTest(false, `Tray startup initialization failed: ${error.message}`);
    }
    // A Wayland bar can start after the widget, and GNOME on Xorg has no tray without a
    // StatusNotifier host, so both want to know when one shows up (or that none will).
    if (process.platform === 'linux' && (waylandSession || isGnome()) && !IS_SMOKE_TEST_MODE) {
      startTrayHostWatch();
    }

    try {
      registerGlobalHotkeys();
    } catch (error) {
      log.warn('Global hotkey startup initialization failed:', error.message);
    }

    try {
      // On Wayland this rebinds all hotkeys through the portal once it confirms
      // availability; on X11/other the globalShortcut registration above stands.
      void ensurePortalShortcutsBackendInitialized();
    } catch (error) {
      log.warn('Portal shortcut startup initialization failed:', error.message);
    }

    try {
      setupEntityAlerts();
    } catch (error) {
      log.warn('Entity alert startup initialization failed:', error.message);
    }

    try {
      registerPopupHotkey();
    } catch (error) {
      log.warn('Popup hotkey startup initialization failed:', error.message);
    }

    setupProfileSyncWakeTriggers();
    syncPcPresenceMonitorWithConfig();
    void profileSyncEngine.start().catch((error) => {
      log.warn('Profile sync startup initialization failed:', error.message);
    });
    if (!IS_SMOKE_TEST_MODE) localePackRefresher.start();
  }, 1000);
}

// IPC handlers for configuration
ipcRoutes.handle('renderer-ready', () => {
  if (IS_SMOKE_TEST_MODE) {
    smokeTestRendererReady = true;
    maybeFinishSmokeTest();
  }
  // The saved theme, accent and glass are applied by now, so the first frame the user sees is final.
  mainWindowReveal.release();
  externalDelivery.loaded().catch(reportExternalFailure);
  return { success: true };
});

ipcRoutes.handle('get-config', () => {
  return sanitizeConfigForRenderer(config);
});

ipcRoutes.handle('get-window-displays', () => {
  return getWindowDisplaySettings();
});

ipcRoutes.handle('get-locale-bootstrap', () => {
  return localizationService.getLocaleBootstrap(config?.ui?.language || 'auto');
});

ipcRoutes.handle('get-locale-packs', async (_sender, forceRefresh = false) => {
  try {
    return await localizationService.listLocalePacks(!!forceRefresh);
  } catch (error) {
    log.warn('Failed to load locale pack manifest:', error);
    // Electron does not preserve custom properties on thrown IPC errors.
    // Return plain data so installed languages remain usable while offline.
    return {
      error: 'manifest_unavailable',
      installedPacks: Array.isArray(error?.installedPacks) ? error.installedPacks : [],
    };
  }
});

ipcRoutes.handle('download-locale-pack', async (_sender, locale) => {
  const pack = await localizationService.downloadLocalePack(locale);
  pushConfigToRenderer();
  if (tray) {
    createTray();
  }
  return {
    success: true,
    pack,
    localeBootstrap: localizationService.getLocaleBootstrap(config?.ui?.language || 'auto'),
    // The mutation is complete. Settings refreshes the remote catalog separately.
    packs: localizationService.listInstalledLocalePacks(),
  };
});

ipcRoutes.handle('remove-locale-pack', async (_sender, locale) => {
  const result = localizationService.removeLocalePack(locale);
  pushConfigToRenderer();
  if (tray) {
    createTray();
  }
  return {
    success: true,
    ...result,
    localeBootstrap: localizationService.getLocaleBootstrap(config?.ui?.language || 'auto'),
    // The mutation is complete. Settings refreshes the remote catalog separately.
    packs: localizationService.listInstalledLocalePacks(),
  };
});

ipcRoutes.handle('replace-config-entity-id', async (_sender, rawOldEntityId, rawNewEntityId) => {
  const oldEntityId = normalizeIpcEntityIdForKey(rawOldEntityId);
  const newEntityId = normalizeIpcEntityIdForKey(rawNewEntityId);
  if (!oldEntityId || !newEntityId) {
    return {
      success: false,
      error: 'Invalid entity ID replacement',
      config: sanitizeConfigForRenderer(config),
    };
  }
  if (oldEntityId === newEntityId) {
    return { success: true, changed: false, config: sanitizeConfigForRenderer(config) };
  }

  // This transformation runs inside the same serialized queue as update-config,
  // so it always starts from the latest authoritative main-process snapshot.
  const replacement = replaceConfigEntityIdReferences(config, oldEntityId, newEntityId);
  if (!replacement.changed) {
    return { success: true, changed: false, config: sanitizeConfigForRenderer(config) };
  }

  const persistence = await configStore.apply(
    () => {
      const next = {
        ...replacement.config,
        profileSync: { ...(replacement.config.profileSync || {}) },
      };
      normalizeDesktopPinsConfig(next);
      normalizeTrayEntitiesConfigInPlace(next);
      pruneConfig(next);
      return next;
    },
    { origin: 'entity-replacement' }
  );
  if (!persistence.success) {
    return {
      success: false,
      error: mainT('Failed to save entity replacement: {{error}}', { error: persistence.error }),
      config: sanitizeConfigForRenderer(config),
    };
  }
  return {
    success: true,
    changed: true,
    config: buildRendererConfigAfterChange(persistence),
  };
});

ipcRoutes.handle('update-config', async (_sender, newConfig) => {
  if (!isPlainObject(newConfig)) {
    return { success: false, error: 'Invalid config payload' };
  }
  log.debug('Updating configuration');
  let windowDisplayPatch = {};
  let displayChoiceState;
  if (Object.prototype.hasOwnProperty.call(newConfig, 'windowDisplayChoice')) {
    try {
      if (electronScreen.ensureDisplayIdentities) {
        await electronScreen.ensureDisplayIdentities(newConfig.windowDisplayChoice);
      }
      displayChoiceState = {
        moveRevision: mainWindow?.__userMoveRevision || 0,
        recoveryBounds: mainWindow?.__displayRecoveryUserBounds,
      };
      windowDisplayPatch = getWindowDisplayChoicePatch(newConfig.windowDisplayChoice);
    } catch (error) {
      return {
        success: false,
        error: mainTError(error),
        config: sanitizeConfigForRenderer(config),
      };
    }
  }
  // Geometry belongs to the main process. An old Settings snapshot must not undo a
  // tray selection or a drag. Only an explicit selector edit requests another display.
  delete newConfig.windowDisplayChoice;
  delete newConfig.windowDisplay;
  delete newConfig.windowPosition;
  const previousEncryptedTokenForRecovery = preservedEncryptedTokenForRecovery;
  const previousDesktopCompanion = { ...(config?.desktopCompanion || {}) };
  const previousHomeAssistant = { ...(config?.homeAssistant || {}) };
  // Development demo state is an IPC-only marker. Never let an overlay renderer
  // write it back into the user's real configuration.
  delete newConfig.developmentDemo;
  pruneConfig(newConfig);
  // A page nobody named is stored unnamed; the renderer fills in the name of the language it is in.
  const customTabs = Array.isArray(newConfig.customTabs)
    ? toStoredPages(newConfig.customTabs)
    : Array.isArray(config.customTabs)
      ? config.customTabs
      : { ...(config.customTabs || {}), ...(newConfig.customTabs || {}) };
  // The sync settings, and what they set off, are the sync engine's to decide.
  const syncSettings = profileSyncEngine.receiveSettings(newConfig);
  if (syncSettings.error) {
    return {
      success: false,
      error: syncSettings.error,
      config: sanitizeConfigForRenderer(config),
    };
  }
  const updates = { ...(config.updates || {}), ...(newConfig.updates || {}) };
  const requestedFallbackUrl = Object.prototype.hasOwnProperty.call(
    newConfig.homeAssistant || {},
    'fallbackUrl'
  )
    ? newConfig.homeAssistant.fallbackUrl
    : previousHomeAssistant.fallbackUrl;
  const homeAssistant = {
    ...(config.homeAssistant || {}),
    ...(newConfig.homeAssistant || {}),
  };
  if (previousHomeAssistant.authMethod === 'oauth') {
    Object.assign(homeAssistant, previousHomeAssistant);
  } else {
    // Entering OAuth creates credentials and runtime state through the dedicated
    // pairing IPC. A renderer config echo cannot opt itself into OAuth.
    homeAssistant.authMethod = 'token';
  }
  homeAssistant.fallbackUrl = getFallbackHomeAssistantUrl({
    homeAssistant: { url: homeAssistant.url, fallbackUrl: requestedFallbackUrl },
  });
  // Keeping the sign-in without a keyring is chosen through its own IPC, behind its warning. A
  // config echo cannot turn it on or off.
  if (previousHomeAssistant.keepSignInWithoutKeyring === true) {
    homeAssistant.keepSignInWithoutKeyring = true;
  } else {
    delete homeAssistant.keepSignInWithoutKeyring;
  }
  const persistence = await configStore.apply(
    (current) => {
      // What the update is merged over, for recognising a stale echo of a pull.
      const prevConfig = JSON.parse(JSON.stringify(current));
      replaceConfigContents(current, {
        ...current,
        ...newConfig,
        ...windowDisplayPatch,
        homeAssistant,
        desktopCompanion: previousDesktopCompanion,
        customTabs,
        profileSync: syncSettings.profileSync,
        updates,
      });
      ensureDateTimeFormatConfigDefaults(current);
      profileSyncEngine.normalizeSettings(current);
      ensureUpdateConfigDefaults(current);
      ensureHaProfileConfigDefaults(current);
      normalizeDesktopPinsConfig(current);
      normalizeTrayEntitiesConfigInPlace(current);
      pruneConfig(current);
      syncSettings.merged(current, prevConfig);
      if (
        TOKEN_RESET_RECOVERY_REASONS.has(current?.tokenResetReason) &&
        !isPlaceholderOrEmptyToken(current.homeAssistant?.token)
      ) {
        delete current.tokenResetReason;
      }
      if (
        current.homeAssistant?.token &&
        current.homeAssistant.token !== HOME_ASSISTANT_TOKEN_PLACEHOLDER
      ) {
        preservedEncryptedTokenForRecovery = null;
      }
    },
    {
      origin: 'settings',
      requiresInitialPreparation: syncSettings.requiresInitialPreparation,
      displayChoiceState,
    }
  );
  if (!persistence.success) {
    syncSettings.notSaved();
    preservedEncryptedTokenForRecovery = previousEncryptedTokenForRecovery;
    log.error('Configuration update was not persisted:', persistence.error);
    return {
      success: false,
      error: mainT('Failed to save settings: {{error}}', { error: persistence.error }),
      config: sanitizeConfigForRenderer(config),
    };
  }
  return buildRendererConfigAfterChange(persistence);
});

// The config a handler answers with after a change: the renderer's copy, with the warnings its
// write and its effects produced.
function buildRendererConfigAfterChange({ persistenceWarnings = [], runtimeWarnings = [] }) {
  const rendererConfig = sanitizeConfigForRenderer(config);
  if (persistenceWarnings.length) {
    rendererConfig.persistenceWarnings = persistenceWarnings;
  }
  if (runtimeWarnings.length) {
    rendererConfig.runtimeWarnings = runtimeWarnings;
  }
  return rendererConfig;
}

ipcRoutes.handle('clear-token-reset-reason', async () => {
  if (isAcknowledgeableTokenResetReason(config?.tokenResetReason)) {
    const persistence = await configStore.apply(
      (current) => {
        delete current.tokenResetReason;
      },
      { origin: 'renderer-setting' }
    );
    if (!persistence.success) {
      return {
        success: false,
        error: mainT('Failed to save token recovery acknowledgement: {{error}}', {
          error: persistence.error,
        }),
        config: sanitizeConfigForRenderer(config),
      };
    }
    return buildRendererConfigAfterChange(persistence);
  }
  return sanitizeConfigForRenderer(config);
});

/**
 * Runs once a start can ask about the keyring. The Unprotected sign-in is for a setup that chose it
 * and has no keyring, so anything else is put right here: a file left without the choice is
 * deleted, and with a keyring now available the sign-in moves into it, the file goes and the choice
 * is withdrawn (a keyring that disappears again brings the warning back, not a silent plain file).
 * The keyring is only asked about when the choice was made, so it never prompts anyone else.
 *
 * @returns {Promise<boolean>} Whether the config changed.
 */
async function settleUnprotectedSignIn() {
  if (!keepsSignInWithoutKeyring(config)) {
    try {
      unprotectedSignIn.clear();
    } catch (error) {
      log.warn('Could not delete the unprotected sign-in file:', error);
    }
    return false;
  }
  if (!isSecureProfileSyncStorageAvailable(safeStorage, process.platform)) return false;
  // The choice is withdrawn only once the keyring has really taken the sign-in. One that says it
  // is there and then refuses to seal leaves the file, and the choice, for the next start: it is
  // asked to seal the access token itself before anything is written.
  const usesOAuth = config.homeAssistant?.authMethod === 'oauth';
  const token = config.homeAssistant?.token;
  try {
    safeStorage.encryptString(
      !usesOAuth && !isPlaceholderOrEmptyToken(token) ? token : 'keyring check'
    );
  } catch (error) {
    log.warn('The keyring would not seal the Home Assistant sign-in; it stays where it is:', error);
    return false;
  }
  // The file as it is now, for a move that the save below never records.
  const putFileBack = rememberUnprotectedSignIn(unprotectedSignIn);
  if (usesOAuth) {
    try {
      // Reading it seals it into the keyring and deletes the unprotected copy.
      getHomeAssistantOAuthClient().readCredentials();
    } catch (error) {
      log.warn('Could not move the Home Assistant authorization into the keyring:', error);
    }
    if (unprotectedSignIn.read()?.kind === 'oauth') return false;
  }
  // The save seals an access token into config.json, and its unprotected copy goes once that is on
  // disk. A keyring that sealed the token a moment ago and refuses it for the save fails the save
  // (see encodeConfigForSave): nothing is written, the choice is back on, and the file, the only
  // copy of the token, stays for the next start to try again.
  let persistence;
  try {
    persistence = await configStore.apply(
      (current) => {
        delete current.homeAssistant.keepSignInWithoutKeyring;
        tokenMustBeSealedBySave = true;
      },
      { origin: 'startup' }
    );
  } finally {
    tokenMustBeSealedBySave = false;
  }
  if (!persistence.success) {
    log.warn('The choice to keep the sign-in without a keyring stays on:', persistence.error);
    // config.json still holds the choice, so a start without a keyring would look in the file:
    // an authorization already moved out of it goes back, and the next start moves it again.
    try {
      putFileBack();
    } catch (error) {
      log.warn('Could not put the unprotected sign-in file back:', error);
    }
    return false;
  }
  try {
    if (forgetUnprotectedToken(unprotectedSignIn)) {
      log.info('Access token moved into the keyring; the unprotected copy is deleted');
    }
  } catch (error) {
    log.warn('Could not delete the unprotected sign-in file:', error);
  }
  return true;
}

// Keep sign-in without a keyring: on (after its warning, in the wizard or Settings) or off.
ipcRoutes.handle('set-keep-sign-in-without-keyring', async (_sender, enabled) => {
  const failed = (error) => ({ success: false, error, config: sanitizeConfigForRenderer(config) });
  if (typeof enabled !== 'boolean') return failed('Invalid value');
  // Only a Linux session with no keyring has a sign-in that could not be kept otherwise.
  if (
    enabled &&
    (process.platform !== 'linux' ||
      isSecureProfileSyncStorageAvailable(safeStorage, process.platform))
  ) {
    return failed(mainT('A system keyring is available, so your sign-in is already kept there.'));
  }
  // Saving also writes an access token in use to the unprotected file (encodeConfigForSave).
  const persistence = await configStore.apply(
    (current) => {
      current.homeAssistant = current.homeAssistant || {};
      if (enabled) current.homeAssistant.keepSignInWithoutKeyring = true;
      else delete current.homeAssistant.keepSignInWithoutKeyring;
    },
    { origin: 'renderer-setting' }
  );
  if (!persistence.success) {
    return failed(mainT('Failed to save settings: {{error}}', { error: persistence.error }));
  }
  if (!enabled) {
    try {
      unprotectedSignIn.clear();
    } catch (error) {
      log.error('Could not delete the unprotected sign-in file:', error);
      return failed(
        mainT('Could not delete the saved sign-in file: {{error}}', {
          error: error?.message || String(error),
        })
      );
    }
  } else if (config.homeAssistant?.authMethod === 'oauth') {
    // Turned off and on again in one session: the browser sign-in still running goes back in the
    // file.
    try {
      getHomeAssistantOAuthClient().keepSessionCredentials();
    } catch (error) {
      // The sign-in in use is not kept, so the choice does not stand: it goes back off and the
      // failure is reported, as for any setting that could not be saved.
      log.warn('Could not save the running Home Assistant authorization:', error);
      await configStore.apply(
        (current) => {
          delete current.homeAssistant.keepSignInWithoutKeyring;
        },
        { origin: 'renderer-setting' }
      );
      return failed(
        mainT('Failed to save settings: {{error}}', { error: error?.message || String(error) })
      );
    }
  }
  log.info(`Keep sign-in without a keyring: ${enabled ? 'on' : 'off'}`);
  return { success: true, config: buildRendererConfigAfterChange(persistence) };
});

function normalizeHomeAssistantBaseUrlForIpc(rawUrl) {
  return normalizeHomeAssistantBaseUrl(rawUrl);
}

function getHomeAssistantOAuthClient() {
  if (!homeAssistantOAuthClient) {
    homeAssistantOAuthClient = new HomeAssistantOAuthClient({
      safeStorage,
      platform: process.platform,
      userDataPath: serverDirectory,
      openExternal: (url) => shell.openExternal(url),
      postForm: (url, fields) => requestFormWithElectronNet(net, url, fields),
      // The browser pages shown after Home Assistant redirects back to the app.
      translate: (key) => mainT(key),
      getLocale: mainLocale,
      checkAddress: (baseUrl, signal) => checkHomeAssistantAddress(net, baseUrl, { signal }),
      isSecureStorageAvailable: isSecureProfileSyncStorageAvailable,
      unprotectedSignIn,
      keepsSignInWithoutKeyring: () => keepsSignInWithoutKeyring(config),
      log,
      // The wizard, Settings and the reconnect bar say where sign-in has got to; the wizard
      // also offers the sign-in address again.
      onPairingProgress: (progress) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('home-assistant-oauth-progress', progress);
        }
      },
    });
  }
  return homeAssistantOAuthClient;
}

function getCloudSyncClient() {
  if (!cloudSyncClient) {
    cloudSyncClient = new CloudSyncClient({
      serviceUrl: resolveCloudSyncServiceUrl(),
      safeStorage,
      platform: process.platform,
      userDataPath: serverDirectory,
      openExternal: (url) => shell.openExternal(url),
      fetchImpl: (url, init) => net.fetch(url, init),
      isSecureStorageAvailable: isSecureProfileSyncStorageAvailable,
      // Names the session in the account without sending the computer's name.
      deviceName: { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[process.platform] || '',
      // The browser pages shown after signing in hand back to the app.
      translate: (key) => mainT(key),
    });
  }
  return cloudSyncClient;
}

function clearHomeAssistantOAuthRefreshTimer() {
  if (homeAssistantOAuthRefreshTimer) {
    clearTimeout(homeAssistantOAuthRefreshTimer);
    homeAssistantOAuthRefreshTimer = null;
  }
}

function scheduleHomeAssistantOAuthRefresh(expiresAt, delayOverride = null) {
  clearHomeAssistantOAuthRefreshTimer();
  if (config?.homeAssistant?.authMethod !== 'oauth' || isQuitting) return;
  const delay =
    delayOverride === null
      ? Math.max(30_000, Number(expiresAt || 0) - Date.now() - HOME_ASSISTANT_OAUTH_REFRESH_SKEW_MS)
      : Math.max(1000, Number(delayOverride) || HOME_ASSISTANT_OAUTH_RETRY_MS);
  homeAssistantOAuthRefreshTimer = setTimeout(() => {
    homeAssistantOAuthRefreshTimer = null;
    refreshHomeAssistantOAuthSession().catch(logBackgroundFailure('Home Assistant OAuth refresh'));
  }, delay);
  homeAssistantOAuthRefreshTimer.unref?.();
}

async function applyHomeAssistantOAuthSession(session, options = {}) {
  if (!session?.accessToken || !session?.baseUrl) {
    throw new Error('Home Assistant OAuth did not return a usable session');
  }
  const previousRecoveryToken = preservedEncryptedTokenForRecovery;
  // A refreshed access token only lives in memory; a new authorization is written to disk.
  let persistence;
  try {
    persistence = await configStore.apply(
      (current) => {
        const nextConfig = {
          ...current,
          homeAssistant: {
            ...(current.homeAssistant || {}),
            url: session.baseUrl,
            token: session.accessToken,
            tokenEncrypted: false,
            authMethod: 'oauth',
            oauthStatus: 'connected',
            oauthExpiresAt: session.expiresAt,
            oauthAuthorizationId: session.authorizationId,
          },
          desktopCompanion: { ...(current.desktopCompanion || {}) },
        };
        delete nextConfig.homeAssistant.oauthLastError;
        delete nextConfig.homeAssistant.oauthLastErrorCode;
        delete nextConfig.tokenResetReason;
        replaceConfigContents(current, nextConfig);
        ensureDesktopCompanionIdentity();
        preservedEncryptedTokenForRecovery = null;
      },
      { origin: 'home-assistant-auth', persist: options.persist === true }
    );
  } catch (error) {
    preservedEncryptedTokenForRecovery = previousRecoveryToken;
    throw error;
  }
  if (!persistence.success) {
    preservedEncryptedTokenForRecovery = previousRecoveryToken;
    throw new Error(`Failed to save Home Assistant authorization: ${persistence.error}`);
  }

  try {
    scheduleHomeAssistantOAuthRefresh(session.expiresAt);
  } catch (error) {
    if (options.persist !== true) throw error;
    // A timer failure cannot undo an authorization already saved to disk.
    log.warn(
      'Failed to apply OAuth refresh timer after authorization was saved:',
      error?.message || String(error)
    );
  }
  return sanitizeConfigForRenderer(config);
}

/**
 * On Linux, an unavailable credential store usually means the Secret Service keyring was locked
 * or not running yet when the widget started. Chromium keeps that answer until the app
 * restarts, so reconnecting would fail the same way: report it as a keyring problem, which the
 * renderer resolves with a restart. A decrypt failure is left alone: the store was available,
 * so the saved authorization itself is unreadable and only reconnecting can replace it.
 */
function describeLinuxKeyringOAuthError(code, platform = process.platform) {
  const value = String(code || '');
  if (platform === 'linux' && value === 'OAUTH_SECURE_STORAGE_UNAVAILABLE') {
    return 'OAUTH_KEYRING_UNAVAILABLE';
  }
  return value;
}

// A new authorization has nothing saved to read yet: the keyring is why it cannot be saved, which
// a first run must not be told is a saved authorization it cannot read. The remedy is the same.
function describeLinuxKeyringPairingError(code, platform = process.platform) {
  const value = describeLinuxKeyringOAuthError(code, platform);
  return value === 'OAUTH_KEYRING_UNAVAILABLE' ? 'OAUTH_KEYRING_CANNOT_SAVE' : value;
}

// The address in use right now: the fallback while the primary one cannot be reached. The main
// window's connection says which, and a token refresh that had to use the fallback says so too.
let activeHomeAssistantUrl = '';

function getActiveHomeAssistantUrl() {
  return resolveActiveHomeAssistantUrl(config, activeHomeAssistantUrl);
}

/**
 * Asks Home Assistant for a new access token and applies the outcome: the new session, or the
 * failure (offline, or a new authorization needed).
 *
 * The token request runs outside the config queue and only its outcome waits in it. A Home
 * Assistant that silently drops packets (a LAN address away from home, a VPN that is down) holds
 * the request for its full timeout, and in the queue that froze Settings saves, opacity, pin moves
 * and hotkeys each time, and could make a quit give up with "Could not save settings". So callers
 * must not run it inside runSerializedConfigMutation either. An outcome for an authorization that
 * was replaced or disconnected meanwhile is dropped.
 *
 * @returns {Promise<Object|null>} What applying the session returned, or null.
 */
async function refreshHomeAssistantOAuthSession() {
  if (config?.homeAssistant?.authMethod !== 'oauth') return null;
  const authorizationId = config.homeAssistant.oauthAuthorizationId;
  const fallbackUrls = getHomeAssistantUrls(config);
  let session = null;
  let failure = null;
  try {
    // Overlapping calls share one request.
    session = await getHomeAssistantOAuthClient().refresh(null, { fallbackUrls });
    if (!session) {
      // No saved refresh token (already cleared by an invalid grant): retrying cannot help, the
      // user has to authorize again.
      failure = new Error('Saved Home Assistant authorization was not found');
      failure.code = 'OAUTH_INVALID_GRANT';
    } else if (session.activeBaseUrl) {
      activeHomeAssistantUrl = resolveActiveHomeAssistantUrl(config, session.activeBaseUrl);
    }
  } catch (error) {
    failure = error;
  }
  return runSerializedConfigMutation(() => {
    // A new authorization (or a disconnect) while the request was out makes its outcome moot.
    if (
      config?.homeAssistant?.authMethod !== 'oauth' ||
      config.homeAssistant.oauthAuthorizationId !== authorizationId
    ) {
      return null;
    }
    return failure
      ? recordHomeAssistantOAuthRefreshFailure(failure)
      : applyHomeAssistantOAuthSession(session);
  });
}

/**
 * Starts restoring the saved Home Assistant authorization at startup: the windows show it as
 * restoring while the token request runs, outside the config queue. Called from inside the queue.
 */
function startHomeAssistantOAuthRestore() {
  if (config?.homeAssistant?.authMethod !== 'oauth') return;
  config.homeAssistant.oauthStatus = 'restoring';
  pushConfigToRenderer();
  void refreshHomeAssistantOAuthSession().catch(
    logBackgroundFailure('Home Assistant OAuth restore')
  );
}

/**
 * Records a refresh that failed, for the windows (not the file): reauth_required when only a new
 * authorization can help, with the token and authorization cleared; otherwise offline, and a retry
 * is scheduled. Runs in the config queue.
 *
 * @param {Error & {code?: string}} error
 * @returns {Promise<null>}
 */
async function recordHomeAssistantOAuthRefreshFailure(error) {
  // Retrying cannot fix a rejected grant or a saved authorization this system cannot read;
  // only a new authorization can.
  const reauthRequired = [
    'OAUTH_INVALID_GRANT',
    'OAUTH_STORE_READ',
    'OAUTH_STORE_INVALID',
    'OAUTH_STORE_DECRYPT',
    'OAUTH_SECURE_STORAGE_UNAVAILABLE',
  ].includes(error?.code);
  // The connection state is runtime-only: the windows hear about it, the file does not.
  await configStore.apply(
    (current) => {
      current.homeAssistant = current.homeAssistant || {};
      current.homeAssistant.oauthStatus = reauthRequired ? 'reauth_required' : 'offline';
      current.homeAssistant.oauthLastError = String(error?.message || error).slice(0, 512);
      // The renderer shows a translated message for known codes; the text is the fallback.
      current.homeAssistant.oauthLastErrorCode = describeLinuxKeyringOAuthError(error?.code);
      if (reauthRequired) {
        current.homeAssistant.token = HOME_ASSISTANT_TOKEN_PLACEHOLDER;
        delete current.homeAssistant.oauthAuthorizationId;
        delete current.homeAssistant.oauthExpiresAt;
      }
    },
    { origin: 'home-assistant-auth', persist: false }
  );
  if (reauthRequired) {
    clearHomeAssistantOAuthRefreshTimer();
  } else {
    scheduleHomeAssistantOAuthRefresh(null, HOME_ASSISTANT_OAUTH_RETRY_MS);
  }
  return null;
}

ipcRoutes.handle('start-home-assistant-oauth', async (_sender, rawUrl) => {
  // The authorization happens in the browser, which takes focus from the widget. With "hide when focus
  // is lost" on, the widget would be gone by the time the person comes back to it.
  const resumeAutoHide = windowAutoHide.suspend();
  // The page to answer opens in the browser, and "Always on top" would hold the widget over it.
  const resumeAlwaysOnTop = suspendAlwaysOnTop();
  try {
    return await getHomeAssistantOAuthClient().pair(rawUrl, {
      commit: (commitSession) =>
        runSerializedConfigMutation(() =>
          commitSession(async (session) => ({
            success: true,
            config: await applyHomeAssistantOAuthSession(session, { persist: true }),
          }))
        ),
    });
  } catch (error) {
    return {
      success: false,
      code: describeLinuxKeyringPairingError(error?.code || 'OAUTH_PAIRING_FAILED'),
      error: error?.message || 'Home Assistant authorization failed',
    };
  } finally {
    // Bring it back in front whatever the outcome: the connection it was waiting for is made, or
    // the reason it was declined, timed out or failed is waiting in the form. Raising comes first
    // because the browser still has focus, and resuming auto-hide rechecks that blur and would
    // hide the widget about 200 ms later with the message in it.
    try {
      // Before the raise: when the raise ends it settles the window at its resting level.
      resumeAlwaysOnTop();
      showMainWindowFromTray();
    } catch (error) {
      log.warn('Failed to raise the widget after Home Assistant authorization:', error.message);
    } finally {
      resumeAutoHide();
    }
  }
});

// Opens the waiting sign-in's address in the browser again, when the first one did not appear.
ipcRoutes.handle('reopen-home-assistant-oauth', async () => {
  try {
    return { success: await getHomeAssistantOAuthClient().reopenPairingBrowser() };
  } catch (error) {
    return { success: false, error: error?.message || 'Could not open the browser' };
  }
});

// Home Assistant rejected the current access token (revoked authorization, or a token that
// expired while the machine slept). Refresh now instead of waiting for the scheduled refresh; an
// invalid grant turns into reauth_required, which the renderer explains to the user.
ipcRoutes.handle('refresh-home-assistant-oauth', async () => {
  if (config?.homeAssistant?.authMethod !== 'oauth') {
    return { success: false, error: 'Home Assistant authorization is not in use' };
  }
  if (config.homeAssistant.oauthStatus !== 'reauth_required') {
    await refreshHomeAssistantOAuthSession();
  }
  return { success: true, oauthStatus: config?.homeAssistant?.oauthStatus || null };
});

ipcRoutes.handle('cancel-home-assistant-oauth', async () => {
  // Never constructs a client just to cancel: with no pairing in flight there is
  // nothing to abort.
  if (!homeAssistantOAuthClient) return { success: true, canceled: false };
  return { success: true, canceled: homeAssistantOAuthClient.cancelPairing() };
});

ipcRoutes.handle('disconnect-home-assistant-oauth', async () => {
  const updateResult = await runSerializedConfigMutation(async () => {
    clearHomeAssistantOAuthRefreshTimer();
    const persistence = await configStore.apply(
      (current) => {
        const nextConfig = {
          ...current,
          homeAssistant: {
            url: current.homeAssistant?.url || '',
            fallbackUrl: current.homeAssistant?.fallbackUrl || '',
            token: HOME_ASSISTANT_TOKEN_PLACEHOLDER,
            tokenEncrypted: false,
            authMethod: 'token',
            // The choice to stay signed in without a keyring is about this computer, not about
            // the sign-in that is ending: the next one is kept too.
            ...(keepsSignInWithoutKeyring(current) ? { keepSignInWithoutKeyring: true } : {}),
          },
        };
        delete nextConfig.tokenResetReason;
        return nextConfig;
      },
      { origin: 'home-assistant-auth' }
    );
    if (!persistence.success) {
      return { success: false, error: `Failed to save disconnected state: ${persistence.error}` };
    }
    return { success: true, config: sanitizeConfigForRenderer(config) };
  });
  if (!updateResult.success) return updateResult;
  if (IS_DEV_MODE && !app.isPackaged) {
    // The dev profile borrows a copy of production's encrypted refresh token. Remove
    // only the local copy; remotely revoking it would also disconnect production.
    getHomeAssistantOAuthClient().clearCredentials();
    return { ...updateResult, revokedRemotely: false };
  }
  const revocation = await getHomeAssistantOAuthClient().revoke();
  return { ...updateResult, ...revocation };
});

ipcRoutes.handle('get-desktop-companion-registration', async () => {
  if (!config?.desktopCompanion?.desktopId) {
    const result = await configStore.apply(
      () => {
        ensureDesktopCompanionIdentity();
      },
      { origin: 'desktop-companion' }
    );
    if (!result.success) return { success: false, error: result.error };
  }
  return { success: true, registration: getDesktopCompanionRegistration() };
});

const mobileApp = createMobileApp({
  getSession: () => {
    if (config?.ui?.mobileAppEnabled !== true || !config.homeAssistant?.token) return null;
    const [server] = getHomeAssistantUrls(config);
    if (!server) return null;
    return {
      server,
      url: getActiveHomeAssistantUrl(),
      // OAuth refreshes rotate the token while retaining the same authorization.
      account: nodeCrypto
        .createHash('sha256')
        .update(config.homeAssistant.oauthAuthorizationId || config.homeAssistant.token)
        .digest('hex'),
      token: config.homeAssistant.token,
      get snapshot() {
        return pcPresenceMonitor.getSnapshot();
      },
      media: config.ui.mobileAppMediaDevices === true,
    };
  },
  store: createRegistrationStore(userDataPath, safeStorage, () =>
    isSecureProfileSyncStorageAvailable(safeStorage, process.platform)
  ),
  fetchImpl: (url, init) => net.fetch(url, init),
  version: app.getVersion(),
  showPopup: (card, onAction) =>
    !isLayerShellChildProcess && alertPopupManager.show(card, onAction),
  notify: ({ title, body }) => {
    if (!ElectronNotification.isSupported()) return;
    const notification = new ElectronNotification({ title, body });
    notification.on('click', () => focusMainWindow());
    notification.show();
  },
  warn: (message) => log.warn(message),
});

ipcRoutes.handle('sync-mobile-app', (_sender, url, missing) => mobileApp.sync(url, missing));
ipcRoutes.handle('receive-mobile-app-push', (_sender, id, event) => mobileApp.receive(id, event));

ipcRoutes.handle('get-desktop-companion-state', () => {
  return getDesktopCompanionState();
});

ipcRoutes.handle('apply-desktop-companion-command', async (_sender, action) => {
  if (!['show', 'hide', 'toggle'].includes(action)) {
    const result = await applyPcCommand(action, config?.ui, log);
    return result.success ? { success: true, state: getDesktopCompanionState() } : result;
  }
  if (action === 'show' || (action === 'toggle' && !mainWindow?.isVisible())) {
    showMainWindowFromTray();
  } else {
    hideMainWindowToTray();
  }
  return { success: true, state: getDesktopCompanionState() };
});

const { registerConnectionRoutes } = require('./src/main/connection-routes.cjs');
registerConnectionRoutes({
  get config() {
    return config;
  },
  ipcRoutes,
  isPlaceholderOrEmptyToken,
  normalizeHomeAssistantBaseUrlForIpc,
  get activeHomeAssistantUrl() {
    return activeHomeAssistantUrl;
  },
  set activeHomeAssistantUrl(value) {
    activeHomeAssistantUrl = value;
  },
});

ipcRoutes.handle('pin-entity-to-desktop', async (_sender, entityId, supportInfo = null) => {
  return pinEntityToDesktopInternal(entityId, supportInfo);
});

ipcRoutes.handle('set-desktop-pin-edit-mode', (_sender, enabled) => {
  return setDesktopPinEditMode(enabled);
});

// Only the main window may act on any pin. Every other role, today's desktop pins and any added
// later, acts only on its own entity, so a new role starts out restricted.
ipcRoutes.handle('update-desktop-pin-bounds', async (sender, entityId, nextBounds = {}) => {
  if (sender.role !== 'main' && normalizeEntityId(entityId) !== sender.entityId) {
    return { success: false, error: 'Unauthorized' };
  }
  return updateDesktopPinBounds(entityId, nextBounds);
});

ipcRoutes.handle('nudge-desktop-pin', async (sender, entityId, delta = {}) => {
  if (sender.role !== 'main' && normalizeEntityId(entityId) !== sender.entityId) {
    return { success: false, error: 'Unauthorized' };
  }
  return nudgeDesktopPin(entityId, delta);
});

ipcRoutes.handle(
  'sync-desktop-pin-content-min-bounds',
  async (sender, entityId, minBounds = {}) => {
    if (sender.role !== 'main' && normalizeEntityId(entityId) !== sender.entityId) {
      return { success: false, error: 'Unauthorized' };
    }
    return syncDesktopPinContentMinBounds(entityId, minBounds);
  }
);

ipcRoutes.handle('unpin-entity-from-desktop', async (_sender, entityId) => {
  return unpinEntityFromDesktopInternal(entityId);
});

const { createAlertPopupsController } = require('./src/main/alert-popups.cjs');
const { alertPopupManager, watchAlertPopupDisplays } = createAlertPopupsController({
  PRELOAD_SCRIPT_PATH,
  get omarchyThemeWatcher() {
    return omarchyThemeWatcher;
  },
  isLayerShellChildProcess,
  electronScreen,
  hardenRendererNavigation,
  getAlertPopupWindowTitle,
  usesCompositorOwnedPlacement,
  get config() {
    return config;
  },
  NATIVE_GLASS_SUPPORTED,
  getWindowTransparencyOptions,
  ipcRoutes,
  normalizeDesktopPinActionError,
  forwardDesktopPinActionToMainWindow,
  keepOutOfTaskbarWhenShown,
  focusMainWindow,
  appRoot: __dirname,
});

ipcRoutes.handle('get-desktop-pin-bootstrap', (sender, entityId) => {
  const normalizedEntityId = normalizeEntityId(entityId);
  if (sender.role !== 'main' && normalizedEntityId !== sender.entityId) {
    return { success: false, error: 'Unauthorized' };
  }
  // The cache can be empty here even though pins exist: an unpin-then-repin pair whose
  // config broadcasts coalesced in the preload echo buffer never shows the main renderer
  // an empty-pin state, so its transition detector stays quiet. Asking it directly makes
  // the bootstrap independent of the renderer observing every intermediate config.
  const now = performance.now();
  if (
    !hasPublishedHaSnapshot &&
    now - desktopPinSnapshotRequestedAt >= DESKTOP_PIN_SNAPSHOT_REQUEST_COALESCE_MS &&
    mainWindow &&
    !mainWindow.isDestroyed()
  ) {
    desktopPinSnapshotRequestedAt = now;
    mainWindow.webContents.send('desktop-pin-snapshot-needed');
  }
  return {
    entityId: normalizedEntityId,
    entity: latestEntityStates.get(normalizedEntityId) || null,
    ...stripSnapshot(config?.desktopStrips?.[normalizedEntityId], latestEntityStates),
    unitSystem: latestHaUnitSystem,
    hasSnapshot: hasPublishedHaSnapshot,
    pinBounds: savedPinBounds(normalizedEntityId) || null,
    supportsWindowPositioning: !usesCompositorOwnedPlacement,
    config: {
      ...createDesktopPinRendererConfig(config),
      desktopAppearance: omarchyThemeWatcher?.get() || null,
      desktopCapabilities: {
        layerMode: isLayerShellChildProcess,
        canDrag: isLayerShellChildProcess && isHyprland(),
        nativeGlassSupported: NATIVE_GLASS_SUPPORTED,
      },
    },
    connection: createDesktopPinConnectionState(config, {
      secureStoragePending: hasDeferredSecureConfigWork(),
      runtimeState: latestHaConnectionState,
    }),
    isPinned: !!savedPinBounds(normalizedEntityId),
    editMode: desktopPinEditMode,
  };
});

ipcRoutes.handle('publish-ha-connection-state', (_sender, status) => {
  if (!['connecting', 'connected', 'disconnected', 'auth-failed'].includes(status)) {
    return { success: false, error: 'Invalid connection state' };
  }
  latestHaConnectionState = status;
  externalDelivery.flush().catch(reportExternalFailure);
  pinWindowIds().forEach((entityId) => {
    sendDesktopPinUpdate(entityId, { type: 'connection' });
  });
  omarchyBarPublisher?.update();
  deliverPendingOmarchyBarAction();
  return { success: true };
});

// The renderer describes exactly the tiles the Omarchy bar asked for (config.omarchyBarEntities),
// as a full set each time, with the line icons they use.
ipcRoutes.handle('publish-omarchy-bar-tiles', (_sender, payload) => {
  if (!omarchyBarPublisher) return { success: true, discarded: true };
  const wanted = new Set(getOmarchyBarEntities().all);
  omarchyBarTiles.clear();
  omarchyBarIcons.clear();
  if (isPlainObject(payload?.tiles)) {
    Object.entries(payload.tiles).forEach(([entityId, tile]) => {
      const normalizedEntityId = normalizeEntityId(entityId);
      if (!wanted.has(normalizedEntityId)) return;
      const cleaned = cleanOmarchyBarTile(normalizedEntityId, tile);
      if (cleaned) omarchyBarTiles.set(normalizedEntityId, cleaned);
    });
  }
  if (isPlainObject(payload?.icons)) {
    Object.entries(payload.icons).forEach(([name, svg]) => {
      const cleaned = cleanLineIconSvg(svg);
      if (cleaned && /^[a-z0-9-]{1,40}$/.test(name)) omarchyBarIcons.set(name, cleaned);
    });
  }
  omarchyBarPublisher.update();
  deliverPendingOmarchyBarAction();
  return { success: true, count: omarchyBarTiles.size };
});

ipcRoutes.handle('publish-ha-unit-system', (_sender, unitSystem) => {
  const normalized = normalizeHaUnitSystem(unitSystem);
  if (!normalized) return { success: false, error: 'Invalid unit system' };
  if (JSON.stringify(normalized) === JSON.stringify(latestHaUnitSystem)) return { success: true };
  latestHaUnitSystem = normalized;
  pinWindowIds().forEach((entityId) => {
    sendDesktopPinUpdate(entityId, { type: 'unit-system' });
  });
  return { success: true };
});

ipcRoutes.handle('publish-ha-snapshot', (_sender, states) => {
  // A publish can already be in flight while the last pin is removed; caching it would
  // recreate the state map syncDesktopPinWindowsWithConfig just dropped. `discarded`
  // tells the renderer's coalescing that joining this publish did not deliver a
  // snapshot, so a request that raced it re-publishes instead of stalling.
  if (!hasConfiguredDesktopPins()) {
    return { success: true, count: 0, discarded: true };
  }
  hasPublishedHaSnapshot = true;
  desktopPinSnapshotRequestedAt = Number.NEGATIVE_INFINITY;
  latestEntityStates.clear();
  if (isPlainObject(states)) {
    Object.entries(states).forEach(([entityId, entity]) => {
      const normalizedEntityId = normalizeEntityId(entityId);
      if (!normalizedEntityId || !isPlainObject(entity)) return;
      latestEntityStates.set(normalizedEntityId, entity);
    });
  }

  pinWindowIds().forEach((entityId) => {
    sendDesktopPinUpdate(entityId, { type: 'entity' });
  });

  return { success: true, count: latestEntityStates.size };
});

ipcRoutes.handle('publish-ha-entity-update', (_sender, entity) => {
  const normalizedEntityId = normalizeEntityId(entity?.entity_id);
  if (!normalizedEntityId || !isPlainObject(entity)) {
    return { success: false, error: 'Invalid entity payload' };
  }
  if (!hasConfiguredDesktopPins()) {
    return { success: true };
  }

  latestEntityStates.set(normalizedEntityId, entity);
  sendDesktopPinUpdate(normalizedEntityId, { type: 'entity' });
  for (const [id, strip] of Object.entries(config.desktopStrips || {})) {
    if (strip.entityIds.includes(normalizedEntityId)) sendDesktopPinUpdate(id, { type: 'entity' });
  }
  return { success: true };
});

ipcRoutes.handle('publish-camera-pin-signal', (_sender, entityId, signal) => {
  const pin = desktopPinWindows.get(entityId);
  if (pin && !pin.isDestroyed() && getDesktopPinDomain(entityId) === 'camera') {
    pin.webContents.send('desktop-pin-update', { entityId, cameraSignal: signal });
  }
});

function changeDesktopStrip(id, action, entityId, secondId) {
  runBackgroundConfigMutation(async () => {
    const creating = action === 'create';
    if (creating || action === 'add') trayQuickActions.setPinsHidden(false, 'strip pinned');
    const result = await configStore.apply(
      (current) => {
        current.desktopStrips ||= {};
        if (creating) {
          const strip = { entityIds: [entityId, secondId], orientation: 'horizontal' };
          strip.bounds = getDesktopPinOpenPlacement(id, strip).origin;
          current.desktopStrips[id] = strip;
        } else {
          const strip = current.desktopStrips[id];
          if (!strip) return;
          if (action === 'unpin') {
            delete current.desktopStrips[id];
            if (current.layerPositions) delete current.layerPositions[id];
          } else {
            editStrip(strip, action, entityId);
          }
        }
        normalizeDesktopPinsConfig(current);
      },
      { origin: 'desktop-pins', focusEntityId: creating ? id : null }
    );
    if (!result.success) log.warn('Desktop strip save failed:', result.error);
  }, 'desktop strip');
}

function desktopStripMenuItems(entityId, candidates) {
  const available = (id) => id !== entityId && resolveDesktopPinProfile(id).supported;
  const choices = Array.isArray(candidates)
    ? [...new Set(candidates)].filter((id) => stripMembers([id]).length && available(id))
    : [];
  const existing = Object.entries(config.desktopStrips || {}).filter(
    ([, strip]) => strip.entityIds.length < MAX_TILES && !strip.entityIds.includes(entityId)
  );
  const items = [];
  if (choices.length)
    items.push({
      label: mainT('Create desktop strip with'),
      submenu: choices.map((id) => ({
        label: getTrayEntityDisplayName(id),
        click: () => changeDesktopStrip('strip:' + nodeCrypto.randomUUID(), 'create', entityId, id),
      })),
    });
  if (existing.length)
    items.push({
      label: mainT('Add to desktop strip'),
      submenu: existing.map(([id, strip]) => ({
        label: strip.entityIds.map(getTrayEntityDisplayName).join(' · '),
        click: () => changeDesktopStrip(id, 'add', entityId),
      })),
    });
  return items;
}

function stripTileMenu(id, strip, entityId) {
  const index = strip.entityIds.indexOf(entityId);
  const edit = (action) => () => changeDesktopStrip(id, action, entityId);
  return [
    {
      label: mainT('Controls'),
      click: () => {
        if (!config.desktopStrips?.[id]?.entityIds.includes(entityId)) return;
        focusMainWindow();
        void forwardDesktopPinActionToMainWindow(entityId, 'strip-controls');
      },
    },
    { type: 'separator' },
    { label: mainT('Move earlier'), enabled: index > 0, click: edit('earlier') },
    {
      label: mainT('Move later'),
      enabled: index < strip.entityIds.length - 1,
      click: edit('later'),
    },
    { label: mainT('Remove tile'), enabled: strip.entityIds.length > 2, click: edit('remove') },
    { type: 'separator' },
    {
      label: mainT('Horizontal'),
      type: 'radio',
      checked: strip.orientation === 'horizontal',
      click: edit('horizontal'),
    },
    {
      label: mainT('Vertical'),
      type: 'radio',
      checked: strip.orientation === 'vertical',
      click: edit('vertical'),
    },
    { type: 'separator' },
    { label: mainT('Unpin desktop strip'), click: edit('unpin') },
  ];
}

ipcRoutes.handle('request-desktop-pin-action', (sender, entityId, action, payload = {}) => {
  let normalizedEntityId = normalizeEntityId(entityId);
  let normalizedAction = typeof action === 'string' ? action.trim() : '';
  let normalizedPayload = payload;
  if (!normalizedEntityId || !normalizedAction) {
    return { success: false, error: 'Invalid desktop pin action' };
  }
  if (sender.role === 'desktop-pin' && isStripId(sender.entityId)) {
    const strip = config.desktopStrips?.[sender.entityId];
    if (!strip?.entityIds.includes(normalizedEntityId))
      return { success: false, error: 'Unauthorized' };
    if (normalizedAction === 'show-context-menu') {
      const menu = Menu.buildFromTemplate(
        stripTileMenu(sender.entityId, strip, normalizedEntityId)
      );
      protectAutoHideDuringMenu(menu).popup({ window: sender.window });
      return { success: true };
    }
    // Strip windows never choose a service or its data. The main renderer resolves the current
    // primary action, including confirmations, against its own live state.
    if (normalizedAction !== 'strip-primary' || desktopPinEditMode)
      return { success: false, error: 'Unauthorized' };
    const entity = latestEntityStates.get(normalizedEntityId);
    if (!entity || latestHaConnectionState !== 'connected')
      return { success: false, error: 'Unavailable' };
    const description = describeEntity(entity);
    if (
      description.click === 'dialog' ||
      description.click === 'none' ||
      description.confirm ||
      normalizedEntityId.startsWith('script.')
    )
      focusMainWindow();
    return forwardDesktopPinActionToMainWindow(normalizedEntityId, normalizedAction);
  }
  if (sender.role !== 'main' && normalizedEntityId !== sender.entityId) {
    return { success: false, error: 'Unauthorized' };
  }
  // Every window but the main one gets the pin's allowed actions, with targeting fields removed.
  if (sender.role !== 'main') {
    const normalizedRequest = normalizeDesktopPinActionRequest(
      normalizedEntityId,
      normalizedAction,
      payload
    );
    if (!normalizedRequest.success) return normalizedRequest;
    normalizedEntityId = normalizedRequest.entityId;
    normalizedAction = normalizedRequest.action;
    normalizedPayload = normalizedRequest.payload;
  }

  if (normalizedAction === 'open-settings') {
    focusMainWindow();
    mainWindow?.webContents?.send('open-settings');
    return { success: true, forwarded: true };
  }

  if (normalizedAction === 'open-in-home-assistant') {
    const mode = normalizedPayload?.mode === 'edit' ? 'edit' : 'view';
    const haEntity = latestEntityStates.get(normalizedEntityId) || normalizedEntityId;
    const url = buildHomeAssistantEntityUrl(getActiveHomeAssistantUrl(), haEntity, { mode });
    if (!url) {
      return { success: false, error: 'Home Assistant URL is not configured' };
    }
    const opened = routeExternalHttpLink(url);
    return opened
      ? { success: true, url }
      : { success: false, error: 'Failed to open Home Assistant URL' };
  }

  if (normalizedAction === 'show-context-menu') {
    const targetWindow =
      sender?.window && !sender.window.isDestroyed?.()
        ? sender.window
        : desktopPinWindows.get(normalizedEntityId);
    if (!targetWindow || targetWindow.isDestroyed?.()) {
      return { success: false, error: 'Desktop pin window is not available' };
    }
    const haEntity = latestEntityStates.get(normalizedEntityId) || normalizedEntityId;
    const template = buildDesktopPinContextMenuTemplate({
      baseUrl: getActiveHomeAssistantUrl(),
      entity: haEntity,
      t: mainT,
      openUrl: (url) => routeExternalHttpLink(url),
      onFocusMain: () => focusMainWindow(),
      onUnpin: () => {
        void runSerializedConfigMutation(() => unpinEntityFromDesktopInternal(normalizedEntityId))
          .then((result) => {
            if (result?.success === false) {
              log.warn(`Desktop pin menu unpin failed: ${result.error}`);
            }
          })
          .catch((error) => {
            log.warn('Desktop pin menu unpin failed:', error.message);
          });
      },
    });
    if (!template.length) {
      return { success: false, error: 'Desktop pin menu is empty' };
    }
    const menu = Menu.buildFromTemplate(template);
    const resumeAutoHide = windowAutoHide.suspend();
    try {
      menu.popup({ window: targetWindow, callback: resumeAutoHide });
    } catch (error) {
      resumeAutoHide();
      throw error;
    }
    return { success: true };
  }

  if (normalizedAction === 'open-details' || normalizedAction === 'focus-main') {
    focusMainWindow();
  }

  if (!mainWindow || mainWindow.isDestroyed()) {
    return { success: false, error: 'Main window is not available' };
  }

  return forwardDesktopPinActionToMainWindow(
    normalizedEntityId,
    normalizedAction,
    normalizedPayload,
    { awaitResponse: normalizedAction === 'service-call' || normalizedAction === 'camera-signal' }
  );
});

ipcRoutes.handle('desktop-pin-action-response', (sender, requestId, response = {}) => {
  const normalizedRequestId = typeof requestId === 'string' ? requestId.trim() : '';
  if (!normalizedRequestId) {
    return { success: false, error: 'Invalid desktop pin action request ID' };
  }

  if (!mainWindow || mainWindow.isDestroyed() || sender.webContents !== mainWindow.webContents) {
    return { success: false, error: 'Desktop pin action responses must come from the main window' };
  }

  const settled = settleDesktopPinActionRequest(
    normalizedRequestId,
    'resolve',
    normalizeDesktopPinActionResponse(response)
  );

  if (!settled) {
    return { success: false, error: 'Unknown desktop pin action request ID' };
  }

  return { success: true };
});

ipcRoutes.handle('publish-tray-quick-access', (_sender, rawItems) => {
  return trayController.publishQuickAccess(rawItems);
});

ipcRoutes.handle('update-tray-entity-icon', (_sender, payload) => {
  if (!LIVE_TRAY_VALUES_ENABLED) {
    return { success: false, error: 'Live tray values are turned off in this build.' };
  }
  const sanitized = sanitizeTrayEntityIconPayload(payload);
  if (!sanitized) {
    return { success: false, error: 'Invalid tray icon payload' };
  }
  const trayIcon = trayEntityIcons.get(sanitized.entityId);
  if (!trayIcon || trayIcon.isDestroyed?.()) {
    return { success: false, error: 'Entity is not shown in the tray' };
  }
  try {
    applyTrayEntityIconPayload(trayIcon, sanitized);
    trayEntityTicker.setActive(sanitized.entityId, sanitized.activeTimer);
  } catch (error) {
    log.warn(`Failed to apply tray icon for ${sanitized.entityId}:`, error.message);
    return { success: false, error: error?.message || String(error) };
  }
  return { success: true };
});

const { registerTileMenu } = require('./src/main/tile-menu.cjs');
registerTileMenu({
  LIVE_TRAY_VALUES_ENABLED,
  routeExternalHttpLink,
  get mainWindow() {
    return mainWindow;
  },
  get config() {
    return config;
  },
  runSerializedConfigMutation,
  windowAutoHide,
  latestEntityStates,
  get desktopPinEditMode() {
    return desktopPinEditMode;
  },
  mainT,
  ipcRoutes,
  resolveDesktopPinSupportDecision,
  pinEntityToDesktopInternal,
  unpinEntityFromDesktopInternal,
  setTrayEntityInternal,
  getActiveHomeAssistantUrl,
  desktopStripMenuItems,
});

ipcRoutes.handle('set-opacity', async (_sender, opacity) => {
  const previousOpacity = config.opacity;
  // Ensure opacity is within safe range (50% to 100%)
  const requestedOpacity = Number(opacity);
  let safeOpacity = Number.isFinite(requestedOpacity)
    ? Math.max(0.5, Math.min(1, requestedOpacity))
    : Math.max(0.5, Math.min(1, Number(previousOpacity) || 1));
  try {
    safeOpacity = applyWindowOpacityToAll(safeOpacity, config);
  } catch (error) {
    log.warn('Failed to set main window opacity:', error.message);
  }
  config.opacity = safeOpacity;
  const persistence = await configStore.apply(null, { origin: 'local' });
  if (!persistence.success) {
    config.opacity = previousOpacity;
    try {
      applyWindowOpacityToAll(previousOpacity, config);
    } catch (error) {
      log.warn('Failed to restore main window opacity:', error.message);
    }
    return {
      success: false,
      error: mainT('Failed to save window opacity: {{error}}', { error: persistence.error }),
    };
  }
  return { success: true, opacity: safeOpacity };
});

// The frosted glass value Settings is previewing, while it differs from the saved one. Settings
// puts the saved value back through the same IPC when it is cancelled or closed, and a save makes
// the preview the saved value, so a match means there is no preview left to protect.
let previewFrostedGlassOverride;

function getPreviewFrostedGlassOverride() {
  if (previewFrostedGlassOverride === !!config?.frostedGlass) {
    previewFrostedGlassOverride = undefined;
  }
  return previewFrostedGlassOverride;
}

ipcRoutes.handle('preview-window-effects', (_sender, effects = {}) => {
  if (!mainWindow) return;
  if (typeof effects.alwaysOnTop === 'boolean' || effects.alwaysOnTop === null) {
    setAlwaysOnTopPreview(effects.alwaysOnTop);
  }
  if (typeof effects.frostedGlass === 'boolean') {
    previewFrostedGlassOverride = effects.frostedGlass;
    applyFrostedGlass(getPreviewFrostedGlassOverride());
  }
  if (typeof effects.opacity === 'number') {
    try {
      applyWindowOpacityToAll(effects.opacity, config);
    } catch (error) {
      log.warn('Failed to preview main window opacity:', error.message);
    }
  } else if (typeof effects.frostedGlass === 'boolean') {
    try {
      applyWindowOpacityToAll(config.opacity, config);
    } catch (error) {
      log.warn('Failed to preview main window opacity mode:', error.message);
    }
  }
});

ipcRoutes.handle('set-always-on-top', async (_sender, value) => {
  if (isLayerShellChildProcess) return { success: true, applied: false, supported: false };
  const flag = !!value;
  const previousFlag = !!config.alwaysOnTop;
  config.alwaysOnTop = flag;
  let applied = false;
  try {
    previewAlwaysOnTop = null;
    applyAlwaysOnTopPreference();
    applied =
      !!mainWindow &&
      !mainWindow.isDestroyed() &&
      (popupWindowPresenter.isElevated() || mainWindow.isAlwaysOnTop() === wantsAlwaysOnTop());
  } catch (error) {
    log.warn('Failed to set always on top:', error.message);
  }
  const persistence = await configStore.apply(null, { origin: 'local' });
  if (!persistence.success) {
    config.alwaysOnTop = previousFlag;
    try {
      applyAlwaysOnTopPreference();
    } catch (error) {
      log.warn('Failed to restore always on top:', error.message);
    }
    refreshTrayMenu();
    return {
      success: false,
      error: mainT('Failed to save always-on-top setting: {{error}}', {
        error: persistence.error,
      }),
      applied: false,
    };
  }
  refreshTrayMenu();
  return { success: true, applied };
});

async function updateLayerDrag(drag) {
  const cursor = await readHyprlandCursor();
  if (!cursor || layerDrag !== drag || drag.window.isDestroyed()) return;
  const position = clampLayerPosition(
    { x: drag.origin.x + cursor.x - drag.cursor.x, y: drag.origin.y + cursor.y - drag.cursor.y },
    drag.window.getBounds(),
    layerActualMonitor
  );
  layerPositions.set(drag.id, position);
  layerShellRaiser.place(drag.window.getTitle(), position);
}
// A pin dropped on a layer surface lines up with the other pins the same way a pin window does,
// in the monitor's coordinates that layer positions use.
function snapLayerPinPosition(drag) {
  const position = layerPositions.get(drag.id);
  if (!position || !desktopPinSnapEnabled()) return;
  const { width, height } = drag.window.getBounds();
  const others = [...desktopPinWindows.entries()]
    .filter(([entityId, other]) => entityId !== drag.id && !other.isDestroyed())
    .filter(([entityId]) => layerPositions.has(entityId))
    .map(([entityId, other]) => ({ ...other.getBounds(), ...layerPositions.get(entityId) }));
  const snapped = clampLayerPosition(
    snapDesktopPinPosition(
      { ...position, width, height },
      { others, workArea: layerActualMonitor?.workArea }
    ),
    { width, height },
    layerActualMonitor
  );
  if (snapped.x === position.x && snapped.y === position.y) return;
  layerPositions.set(drag.id, snapped);
  layerShellRaiser.place(drag.window.getTitle(), snapped);
}
ipcRoutes.handle('begin-layer-drag', async (sender) => {
  if (!isLayerShellChildProcess || !isHyprland() || (sender.role !== 'main' && !desktopPinEditMode))
    return { success: false };
  if (layerDrag) return { success: false };
  const cursor = await readHyprlandCursor();
  if (!cursor) return { success: false };
  const target = sender.window;
  const id = target.__desktopPinEntityId || 'main';
  const drag = {
    window: target,
    id,
    cursor,
    origin: layerPositions.get(id) || { x: 20, y: 20 },
    inFlight: null,
  };
  layerDrag = drag;
  drag.timer = setInterval(() => {
    if (drag.inFlight) return;
    drag.inFlight = updateLayerDrag(drag).finally(() => {
      drag.inFlight = null;
    });
  }, 32);
  return { success: true };
});
ipcRoutes.handle('end-layer-drag', async (sender) => {
  const drag = layerDrag;
  if (!drag || drag.window !== sender.window) return { success: false };
  clearInterval(drag.timer);
  await drag.inFlight;
  await updateLayerDrag(drag);
  layerDrag = null;
  if (drag.id !== 'main' && !drag.window.isDestroyed()) snapLayerPinPosition(drag);
  const output = layerActualMonitor?.name;
  if (output) {
    config.layerPositions ||= {};
    config.layerPositions[drag.id] ||= {};
    config.layerPositions[drag.id][output] = layerPositions.get(drag.id);
  }
  return configStore.apply(null, { origin: 'local' });
});

ipcRoutes.handle('get-desktop-blur-status', async () => {
  if (process.platform !== 'linux' || !isHyprland()) return { supported: false };
  return hyprlandBlur.getDesktopBlurStatus();
});

ipcRoutes.handle('set-desktop-blur', async (_sender, enabled) => {
  if (process.platform !== 'linux' || !isHyprland() || typeof enabled !== 'boolean')
    return { success: false, error: 'unsupported' };
  const result = await hyprlandBlur.setDesktopBlur(enabled);
  log.info(
    `Desktop blur for the widget ${enabled ? 'on' : 'off'}: ${result.success ? 'done' : result.error}`
  );
  return { ...result, status: await hyprlandBlur.getDesktopBlurStatus() };
});

// What the first-run welcome step needs to know about the desktop, and nothing else. Unlike
// get-desktop-integration it never asks safe storage which backend it uses: on KDE, or GNOME with a
// locked keyring, that question alone opens an unlock prompt over the first screen.
ipcRoutes.handle('get-desktop-info', () => ({
  hyprland: isHyprland(),
  layerMode: isLayerShellChildProcess,
  // Linux with no tray host (stock GNOME): a closed window has no icon to come back from.
  trayMissing: trayHostMissing,
  // macOS: whether the popup hotkey may listen to the keyboard yet. Asked without the system's
  // prompt, and true everywhere else.
  accessibilityGranted: isAccessibilityGranted({ systemPreferences }),
}));

ipcRoutes.handle('get-desktop-integration', () => {
  return {
    appId: APP_ID,
    version: app.getVersion(),
    platform: process.platform,
    hyprland: isHyprland(),
    layerMode: isLayerShellChildProcess,
    // What to bind to a key in Sway, niri or river to show or hide this widget.
    toggleCommand:
      process.platform === 'linux'
        ? getToggleCommand({
            execPath: process.execPath,
            isPackaged: app.isPackaged,
            appPath: app.getAppPath(),
          })
        : null,
    helperPid: isLayerShellChildProcess ? process.ppid : null,
    output: layerActualMonitor?.name || null,
    preferredOutput: config.layerShellOutputName || null,
    isolatedProfile: IS_ISOLATED_PROFILE,
    shortcuts: isHyprland()
      ? collectPortalShortcuts().map((shortcut) => ({
          id: shortcut.id,
          binding: hyprlandBinding(shortcut.accelerator, shortcut.id),
          legacyBinding: hyprlandBinding(shortcut.accelerator, shortcut.id, APP_ID, 'hyprlang'),
        }))
      : [],
    lastActivation: hotkeysController.lastDesktopShortcutActivation,
    legacyActivation: hotkeysController.lastLegacyDesktopShortcutActivation,
    themeAvailable: !!omarchyThemeWatcher?.get(),
    secureStorageBackend:
      process.platform === 'linux'
        ? safeStorage.getSelectedStorageBackend?.() || 'unavailable'
        : 'system',
    secureStorageAvailable: isSecureProfileSyncStorageAvailable(safeStorage, process.platform),
  };
});

ipcRoutes.handle('get-window-state', () => {
  if (isLayerShellChildProcess) return { alwaysOnTop: false, supported: false, layerMode: true };
  // Neither the temporary popup raise nor standing aside for a browser sign-in is the user's
  // preference, so report the stored value while either is in effect.
  if (popupWindowPresenter.isElevated() || alwaysOnTopSuspensions > 0) {
    return { alwaysOnTop: !!config.alwaysOnTop };
  }
  return { alwaysOnTop: !!(mainWindow && mainWindow.isAlwaysOnTop && mainWindow.isAlwaysOnTop()) };
});

const { registerSettingsRoutes } = require('./src/main/settings-routes.cjs');
registerSettingsRoutes({
  get config() {
    return config;
  },
  profileSyncEngine,
  windowAutoHide,
  mainT,
  sanitizeConfigForRenderer,
  ipcRoutes,
  getCloudSyncClient,
});

// Start at login IPC handlers
const loginItem = createLoginItem({
  app,
  platform: process.platform,
  pkg,
  appName: APP_DISPLAY_NAME,
  env: process.env,
  log,
  isPortableBuild,
  isolated: IS_ISOLATED_PROFILE,
});

ipcRoutes.handle('get-login-item-settings', () => {
  return loginItem.getSettings();
});

ipcRoutes.handle('set-login-item-settings', (_sender, openAtLogin) => {
  return loginItem.setOpenAtLogin(openAtLogin);
});

// Notifications kept until they are dismissed or clicked: one that nothing refers to can be
// collected after show(), taking its click handler with it on some platforms.
const shownRendererCrashNotifications = new Set();
function showRendererCrashNotification({ title, body, onClick }) {
  if (!ElectronNotification.isSupported?.()) return;
  try {
    const notification = new ElectronNotification({ title, body });
    const forget = () => shownRendererCrashNotifications.delete(notification);
    notification.on('click', () => {
      forget();
      onClick();
    });
    notification.on('close', forget);
    shownRendererCrashNotifications.add(notification);
    notification.show();
  } catch (error) {
    log.warn('Could not say that a widget window keeps crashing:', error?.message || error);
  }
}

// Crashed renderers come back on their own, within limits; see src/renderer-crash-recovery.cjs.
const rendererRecovery = createRendererRecovery({
  env: process.env,
  restartApp: () => restartApplication(),
  closePin: (entityId) => closeDesktopPinWindow(entityId),
  recreatePins: () => syncDesktopPinWindowsWithConfig(),
  isPinned: (entityId) => !!savedPinBounds(entityId),
  pinName: (entityId) => getTrayEntityDisplayName(entityId),
  notify: showRendererCrashNotification,
  canRecover: () => !IS_SMOKE_TEST_MODE && !isQuitting && !quitFinalized,
  t: mainT,
  log,
});

async function manageServer(request) {
  try {
    if (quitFinalizationStarted) throw new Error('Shutdown in progress');
    const registry = await serverRegistry.change(request, async (commit) => {
      process.env.HA_WIDGET_LAUNCH_VISIBILITY = 'show';
      await flushConfigForBoundedExit('switching servers', commit);
      // Exit the entire renderer (including pins, companion, streams and alert timers)
      // before the successor opens its own session and starts restoring credentials.
      finishRestart();
    });
    refreshTrayMenu();
    return { success: true, registry };
  } catch (error) {
    log.warn('Server change failed:', error.message);
    refreshTrayMenu();
    return { success: false };
  }
}

ipcRoutes.handle('manage-server', (_event, request) => manageServer(request));

async function restartApplication() {
  log.info('Restarting application');
  // A window still waiting for its first frame is one the user has not been shown yet, not one
  // they hid.
  process.env.HA_WIDGET_LAUNCH_VISIBILITY =
    mainWindow?.isVisible() || mainWindowReveal.isPending() ? 'show' : 'hide';
  await flushConfigForBoundedExit('restarting');
  finishRestart();
}

function finishRestart() {
  shutDownRuntimeAfterConfigFlush();
  quitFinalized = true;
  // Inside a layer-shell child, restart through a fresh helper so the new instance
  // is a layer surface again (the parent environment was restored at whenReady, so
  // the spawn plan reconnects to the real compositor). The old helper's socket must
  // not outlive this process as the app's display, so hand off before exiting. If
  // the helper cannot start, plain app.relaunch() redetects the compositor afresh.
  let replacedByLayerShellHelper = false;
  if (isLayerShellChildProcess) {
    replacedByLayerShellHelper = spawnLayerShellHelper();
  }
  if (replacedByLayerShellHelper) {
    // The helper's child is booting right now; holding the lock until exit would
    // make it lose the race and quit immediately. Release only after the spawn
    // succeeded: dropping it first would leave a window where an unrelated launch
    // could take the lock while this restart can still fail back to relaunch().
    app.releaseSingleInstanceLock();
  } else {
    // app.relaunch() spawns the successor only after this process exits, which is
    // also what frees the lock — no explicit release needed, and holding it until
    // then keeps the single-instance guarantee unbroken.
    app.relaunch(getRelaunchOptions());
  }
  app.exit(0);
}

ipcRoutes.handle('restart-app', async () => {
  try {
    await restartApplication();
    return { success: true };
  } catch (error) {
    log.warn('Failed to restart app:', error.message);
    return { success: false, error: error?.message || String(error) };
  }
});

// A Mac app opened straight from its disk image or from Downloads stops working when the image is
// ejected or the download is tidied away. src/applications-folder-offer.cjs offers to move it.
const applicationsFolderOfferFile = () => path.join(userDataPath, 'applications-folder-offer.json');
// The offer is made before the config is loaded, so the language is read straight from the file.
// No file is a first run, which is asked in the system's language.
let applicationsFolderOfferLanguage = null;
function getApplicationsFolderOfferLanguage() {
  if (applicationsFolderOfferLanguage) return applicationsFolderOfferLanguage;
  let language = '';
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(serverDirectory, CONFIG_FILE_NAME), 'utf8'));
    language = saved?.ui?.language;
  } catch {
    // No config yet, or one that loadConfig will repair after the answer.
  }
  applicationsFolderOfferLanguage = typeof language === 'string' && language ? language : 'auto';
  return applicationsFolderOfferLanguage;
}
const applicationsFolderOffer = createApplicationsFolderOffer({
  platform: process.platform,
  app,
  dialog,
  translate: (key, vars) =>
    localizationService.translate(getApplicationsFolderOfferLanguage(), key, vars),
  // Kept on this computer only, beside the config: the note is about this Mac's copy of the app.
  store: {
    // No file yet is the normal case, not something to warn about.
    read: () =>
      fs.existsSync(applicationsFolderOfferFile())
        ? JSON.parse(fs.readFileSync(applicationsFolderOfferFile(), 'utf8'))
        : null,
    write: (note) => {
      // A first run has not made its folder yet.
      fs.mkdirSync(userDataPath, { recursive: true });
      fs.writeFileSync(applicationsFolderOfferFile(), JSON.stringify(note), { mode: 0o600 });
    },
    clear: () => fs.rmSync(applicationsFolderOfferFile(), { force: true }),
  },
  exists: (file) => fs.existsSync(file),
  restoreStartAtLogin: () => loginItem.setOpenAtLogin(true),
  log,
});

// Not a development run, a packaging check with nobody there to answer, or a test profile.
const skipsApplicationsFolderOffer = () => IS_DEV_MODE || IS_SMOKE_TEST_MODE || IS_ISOLATED_PROFILE;

/**
 * Call once at startup, before the config is loaded and before anything listens for displays or
 * windows. A yes must leave nothing behind: loading writes a first config, and the copy in
 * Applications would then no longer start as a first run.
 * @returns {boolean} Whether the app is on its way to Applications and this run is quitting.
 */
function offerApplicationsFolder() {
  if (skipsApplicationsFolderOffer()) return false;
  // Started by macOS at login, behind whatever the person is doing: asked at the next start by hand.
  if (openedAtLogin()) return false;
  return applicationsFolderOffer.offer() === 'moved';
}

/** Call at every start that goes on to open the app. */
function settleApplicationsFolderMove() {
  if (skipsApplicationsFolderOffer()) return;
  applicationsFolderOffer.settleAfterMove();
}

// The X, Ctrl+W, Alt+F4 and the minimize button hide the widget instead of quitting it, which
// looks the same as quitting to someone who has not found its icon yet (and stock GNOME shows
// none). The notice says where it went; src/still-running-notice.cjs decides who is told and how
// often.
const stillRunningNoticeFile = () => path.join(userDataPath, 'still-running-notice.json');
const stillRunningNotice = createStillRunningNotice({
  platform: process.platform,
  Notification: ElectronNotification,
  translate: (key) => mainT(key),
  onClick: () => showMainWindowFromTray(),
  isTrayMissing: () => trayHostMissing,
  isGnome: () => isGnome(),
  // Kept on this computer only, beside the config: another computer has its own icon to point at.
  store: {
    // No file yet is the normal case, not something to warn about.
    read: () =>
      fs.existsSync(stillRunningNoticeFile())
        ? JSON.parse(fs.readFileSync(stillRunningNoticeFile(), 'utf8'))?.told === true
        : false,
    write: () =>
      fs.writeFileSync(stillRunningNoticeFile(), JSON.stringify({ told: true }), { mode: 0o600 }),
  },
  log,
});

/** Call when a close or a minimize has just hidden the main window. */
function announceStillRunning() {
  // A packaging check closes the window itself, with nobody there to tell.
  if (IS_SMOKE_TEST_MODE || isQuitting) return;
  stillRunningNotice.announce();
}

/**
 * The title bar's minimize button. The widget normally hides to the tray instead, but a desktop
 * with no tray host (stock GNOME without the AppIndicator extension) would then leave no visible
 * way back, so there it minimizes into the window manager's own switcher.
 */
function minimizeMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (process.platform === 'linux' && trayHostMissing) {
    minimizedWithoutTrayHost = true;
    // The window opts out of the taskbar and switcher, which would hide a minimized window too.
    mainWindow.setSkipTaskbar(false);
    mainWindow.minimize();
    return;
  }
  minimizedWithoutTrayHost = false;
  // macOS does not let a 'minimize' listener cancel the miniaturize, so it would leave a Dock tile
  // behind a hidden window. Native Wayland cannot minimize a toplevel reliably.
  if (usesCompositorOwnedPlacement || process.platform === 'darwin') {
    hideMainWindowToTray();
    announceStillRunning();
  } else {
    mainWindow.minimize();
  }
}

ipcRoutes.handle('minimize-window', () => {
  minimizeMainWindow();
});

// The title bar's X. It closes the window exactly as Alt+F4 and Cmd+W do, so the window's own close
// handler decides what that means (hide to the tray, or whatever that handler does on this
// platform) and the app keeps running. Quitting stays with the tray menu and the app menu.
ipcRoutes.handle('close-window', () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
});

// A click on one of the widget's desktop notifications. Shows it the way the tray does, which
// also brings back a widget hidden to the tray and keeps a desktop-layer widget raised.
ipcRoutes.handle('show-window', () => {
  return showMainWindowFromTray();
});

ipcRoutes.handle('focus-window', () => {
  return focusMainWindow();
});

const { createUpdatesController } = require('./src/main/updates.cjs');
const { getUpdatesConfig, configureAutoUpdaterChannel, runTrayUpdateCheck, setupAutoUpdates } =
  createUpdatesController({
    userDataPath,
    APP_DISPLAY_NAME,
    getAutoUpdater,
    get config() {
      return config;
    },
    get isQuitting() {
      return isQuitting;
    },
    get autoUpdateDownloaded() {
      return autoUpdateDownloaded;
    },
    set autoUpdateDownloaded(value) {
      autoUpdateDownloaded = value;
    },
    mainT,
    isPortableBuild,
    ensureUpdateConfigDefaults,
    showMainWindowFromTray,
    get mainWindow() {
      return mainWindow;
    },
    ipcRoutes,
  });

ipcRoutes.handle('quit-and-install', async () => {
  if (!app.isPackaged) {
    return { success: false, error: 'Update install is only available in packaged builds' };
  }
  if (isPortableBuild() || !supportsAutoUpdater(process.platform, process.env)) {
    return { success: false, error: 'In-app updates are not supported for this package' };
  }
  if (!autoUpdateDownloaded) {
    return { success: false, error: 'No downloaded update is ready to install' };
  }
  let recoverInstallFailure = null;
  try {
    const autoUpdater = getAutoUpdater();
    const nativeUpdater = require('electron').autoUpdater;
    await flushConfigForBoundedExit('installing the update');
    let installError = null;
    const stopWatchingInstall = () => {
      autoUpdater.removeListener('error', onInstallError);
      nativeUpdater.removeListener('before-quit-for-update', stopWatchingInstall);
      app.removeListener('before-quit', stopWatchingInstall);
      recoverInstallFailure = null;
    };
    const onInstallError = (error) => {
      installError = error;
      stopWatchingInstall();
      quitFinalized = false;
      quitFinalizationStarted = false;
      isQuitting = false;
      configStore.reopen();
      profileSyncEngine.resume();
    };
    // electron-updater reports installer failures through events, including errors
    // emitted after quitAndInstall returns. Recover only this prepared install,
    // and stop as soon as Electron starts closing windows for a real exit.
    recoverInstallFailure = onInstallError;
    autoUpdater.on('error', onInstallError);
    nativeUpdater.once('before-quit-for-update', stopWatchingInstall);
    app.once('before-quit', stopWatchingInstall);
    // electron-updater closes windows before Electron emits before-quit, so the
    // config and pending window bounds must already be durable at this point.
    quitFinalized = true;
    // The updater relaunches the new build with this process's environment; the
    // layer-shell child environment was already restored at whenReady, so the new
    // build redetects the compositor and hands off afresh.
    autoUpdater.quitAndInstall();
    if (installError) {
      return { success: false, error: installError?.message || String(installError) };
    }
    return { success: true };
  } catch (error) {
    recoverInstallFailure?.(error);
    log.warn('Failed to install downloaded update:', error.message);
    return { success: false, error: error?.message || String(error) };
  }
});

const { registerDiagnostics } = require('./src/main/diagnostics.cjs');
registerDiagnostics({
  get mainWindow() {
    return mainWindow;
  },
  windowAutoHide,
  mainT,
  mainLocale,
  ipcRoutes,
  showMainWindowFromTray,
  appRoot: __dirname,
});

const { createHotkeysController } = require('./src/main/hotkeys.cjs');
const hotkeysController = createHotkeysController({
  IS_ISOLATED_PROFILE,
  IS_SMOKE_TEST_MODE,
  usesLinuxPopupHotkeyBackend,
  get uIOhook() {
    return uIOhook;
  },
  get UiohookKey() {
    return UiohookKey;
  },
  get uiohookAvailable() {
    return uiohookAvailable;
  },
  usesPortalGlobalShortcuts,
  hasLegacyGlobalShortcutFallback,
  get mainWindow() {
    return mainWindow;
  },
  get config() {
    return config;
  },
  get isQuitting() {
    return isQuitting;
  },
  configStore,
  get popupHotkeyPressed() {
    return popupHotkeyPressed;
  },
  set popupHotkeyPressed(value) {
    popupHotkeyPressed = value;
  },
  windowAutoHide,
  popupWindowPresenter,
  linuxPopupHotkeyController,
  trayQuickActions,
  resumePausedHotkeysForEdit,
  mainT,
  withRollbackWarning,
  sanitizeConfigForRenderer,
  ipcRoutes,
  normalizeIpcEntityIdForKey,
  setupEntityAlerts,
});
const {
  setHotkeyRecording,
  collectPortalShortcuts,
  syncPortalShortcuts,
  ensurePortalShortcutsBackendInitialized,
  registerGlobalHotkeys,
  registerPopupHotkey,
} = hotkeysController;

// Entity Alert Management
function setupEntityAlerts() {
  if (!config.entityAlerts.enabled) return;

  // This will be called when entity states change
  // The actual alert logic will be in the renderer process
  log.info('Entity alerts enabled');
}

// Anonymous install count (see src/usage-ping.cjs). Off unless the user turns it
// on in Settings. Packaged builds only, so development, demo and smoke-test runs
// never count as installs.
function setupUsagePing() {
  if (!app.isPackaged || IS_SMOKE_TEST_MODE || IS_DEV_MODE) return;
  if (isUsagePingDisabledByEnv(process.env)) {
    log.info('Anonymous usage ping disabled by environment.');
    return;
  }
  try {
    createUsagePinger({
      fs,
      path,
      userDataDir: app.getPath('userData'),
      randomUUID: () => nodeCrypto.randomUUID(),
      fetchImpl: (url, init) => net.fetch(url, init),
      isEnabled: () => getUpdatesConfig().anonymousUsagePing === true,
      appVersion: app.getVersion(),
      platform: process.platform,
      log,
    }).start();
  } catch (error) {
    log.warn('Usage ping setup failed:', error.message);
  }
}

function freezePendingWindowBoundsForShutdown() {
  if (windowStateSaveTimer) {
    clearTimeout(windowStateSaveTimer);
    windowStateSaveTimer = null;
  }
  desktopPinWindows.forEach((pinWindow) => {
    if (!pinWindow || pinWindow.isDestroyed()) return;
    if (pinWindow.__desktopPinSaveTimer) {
      clearTimeout(pinWindow.__desktopPinSaveTimer);
      pinWindow.__desktopPinSaveTimer = null;
    }
  });
}

function capturePendingWindowBoundsForShutdown() {
  let changed = false;
  freezePendingWindowBoundsForShutdown();
  if (pendingWindowBounds) {
    if (!usesCompositorOwnedPlacement) {
      if (config.windowDisplay && displayChangeTimer === null) {
        config.windowDisplay = rememberWindowDisplayPosition(
          config,
          electronScreen,
          pendingWindowBounds
        );
      }
      config.windowPosition = {
        x: pendingWindowBounds.x,
        y: pendingWindowBounds.y,
      };
    }
    config.windowSize = clampToMinimumWindowSize(pendingWindowBounds);
    pendingWindowBounds = null;
    changed = true;
  }

  desktopPinWindows.forEach((pinWindow, entityId) => {
    if (!pinWindow || pinWindow.isDestroyed()) return;
    if (!pinWindow.__desktopPinSaveTimer && !pinWindow.__desktopPinPendingBounds) return;
    if (!usesCompositorOwnedPlacement) {
      const bounds =
        pinWindow.__desktopPinPendingBounds || getDesktopPinBoundsFromWindow(entityId, pinWindow);

      setSavedPinBounds(entityId, bounds);
      changed = true;
    }
    pinWindow.__desktopPinPendingBounds = null;
  });
  return changed;
}

async function flushConfigForBoundedExit(actionLabel, afterFlush) {
  if (quitFinalizationStarted) {
    throw new Error('An application shutdown is already in progress');
  }
  quitFinalizationStarted = true;
  isQuitting = true;
  freezePendingWindowBoundsForShutdown();
  profileSyncEngine.pause();

  const shutdownAttempt = { canceled: false };
  // Closing the store turns new changes away; this flush runs after the ones already queued.
  const finalization = configStore.close(() => {
    if (shutdownAttempt.canceled) {
      throw new Error(`The timed-out ${actionLabel} attempt was canceled`);
    }
    capturePendingWindowBoundsForShutdown();
    const persistence = configStore.flushSync();
    if (!persistence.success) {
      throw new Error(persistence.error || `Failed to save configuration before ${actionLabel}`);
    }
    afterFlush?.();
  });

  let exitTimeout;
  try {
    await Promise.race([
      finalization,
      new Promise((_, reject) => {
        exitTimeout = setTimeout(() => {
          const error = new Error(
            `Timed out waiting for an active settings or profile-sync operation before ${actionLabel}`
          );
          error.code = 'QUIT_FINALIZATION_TIMEOUT';
          reject(error);
        }, QUIT_FINALIZATION_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    shutdownAttempt.canceled = true;
    configStore.reopen();
    quitFinalizationStarted = false;
    isQuitting = false;
    if (error?.code === 'QUIT_FINALIZATION_TIMEOUT') {
      void finalization
        .catch(() => {})
        .finally(() => {
          if (!quitFinalizationStarted && !isQuitting) {
            profileSyncEngine.resume();
          }
        });
    } else {
      profileSyncEngine.resume();
    }
    throw error;
  } finally {
    if (exitTimeout) clearTimeout(exitTimeout);
  }
}

function shutDownRuntimeAfterConfigFlush() {
  isQuitting = true;
  destroyTrayEntityIcons();
  hyprlandConfigReloadWatcher?.stop();
  omarchyThemeWatcher?.stop();
  clearTimeout(layerRefreshTimer);
  if (layerDrag) clearInterval(layerDrag.timer);
  layerDrag = null;
  closeDevReloadWatchers();
  profileSyncEngine.pause();
  clearHomeAssistantOAuthRefreshTimer();
  hotkeysController.stop();
  trayHostWatch?.stop();
  trayHostWatch = null;
  stopOmarchyBarIntegration();
  kwinWindowRaiser?.close();
  portalColorSchemeWatcher?.close();
  pcSensors.configure(null);
  pcPresenceMonitor.dispose();
}

// A logout or shutdown cannot wait out the bounded save a user's quit waits on, and must never
// stop on the error dialog: the session is gone either way, and a dialog only holds it open until
// systemd kills the process. So quit through the normal path, but exit regardless at a deadline.
function quitForSystemShutdown(reason) {
  systemShutdownRequested = true;
  isQuitting = true;
  const deadline = setTimeout(
    () => exitForSystemShutdown(`${reason}: clean quit did not finish in time`),
    SYSTEM_SHUTDOWN_EXIT_DEADLINE_MS
  );
  deadline.unref?.();
  app.quit();
}

function exitForSystemShutdown(reason) {
  log.warn(`Exiting for system shutdown without a clean quit (${reason})`);
  if (config && !quitFinalized) {
    try {
      const persistence = configStore.flushSync();
      if (!persistence.success) {
        log.error('Could not save configuration before exiting:', persistence.error);
      }
    } catch (error) {
      log.error('Could not save configuration before exiting:', error);
    }
  }
  app.exit(0);
}

// When the current quit started, for the timings logged at each stage. A quit that seems slow
// can then be read off the log: the settings save, the runtime shutdown, or Chromium's own exit
// after the 'quit' event.
let quitRequestedAt = null;
const QUIT_WAIT_NOTICE_MS = 1000;

app.on('before-quit', (event) => {
  if (!gotSingleInstanceLock || !config) return;
  if (quitFinalized) return;
  event.preventDefault();
  if (quitFinalizationStarted) return;

  quitRequestedAt = Date.now();
  log.info('Quit requested; saving settings before exit');
  const waitNotice = setTimeout(() => {
    log.warn('Quit is waiting for an in-progress settings or profile-sync operation to finish');
  }, QUIT_WAIT_NOTICE_MS);
  waitNotice.unref?.();
  void flushConfigForBoundedExit('quitting')
    .then(() => {
      clearTimeout(waitNotice);
      log.info(`Quit: settings saved after ${Date.now() - quitRequestedAt} ms`);
      shutDownRuntimeAfterConfigFlush();
      log.info(`Quit: runtime shut down after ${Date.now() - quitRequestedAt} ms`);
      quitFinalized = true;
      app.quit();
    })
    .catch((error) => {
      clearTimeout(waitNotice);
      if (systemShutdownRequested) {
        exitForSystemShutdown(error?.message || String(error));
        return;
      }
      log.error('Quit canceled because configuration could not be saved:', error);
      // The app stays open, so a later exit that skips this handler must not time from here.
      quitRequestedAt = null;
      dialog.showErrorBox(
        mainT('Could not save settings'),
        `${mainT('The app stayed open because its configuration could not be saved.')}\n\n${
          error?.message || String(error)
        }`
      );
    });
});

app.on('will-quit', () => {
  if (quitRequestedAt !== null) {
    log.info(`Quit: windows closed after ${Date.now() - quitRequestedAt} ms`);
  }
});
app.on('quit', () => {
  if (quitRequestedAt !== null) {
    log.info(`Quit: handing over to Chromium's exit after ${Date.now() - quitRequestedAt} ms`);
  }
});

// Register custom protocol before creating window
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ha',
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

app
  .whenReady()
  .then(() => {
    // An instance that lost the single-instance lock is already on its way out. It must not load the
    // config, put up a tray icon, or claim the hotkeys that belong to the instance still running.
    if (!gotSingleInstanceLock) return;
    // Asked before there is a config, a window or a sign-in to lose, and before anything below
    // starts listening: a yes quits this run and reopens the app from Applications, where it
    // starts as it would have started here.
    if (offerApplicationsFolder()) return;
    settleApplicationsFolderMove();
    watchDisplayChanges();
    watchAlertPopupDisplays();
    // The installer / desktop entry normally handles this. Never take over an
    // existing association or register a temporary portable executable.
    if (
      app.isPackaged &&
      !IS_DEV_MODE &&
      !IS_SMOKE_TEST_MODE &&
      !IS_ISOLATED_PROFILE &&
      !process.env.PORTABLE_EXECUTABLE_DIR &&
      !process.env.APPIMAGE
    ) {
      try {
        if (!app.getApplicationNameForProtocol('hadw://show'))
          app.setAsDefaultProtocolClient('hadw');
      } catch (error) {
        reportExternalFailure(error);
      }
    }
    void refreshDisplayIdentities();

    // Inside a layer-shell child the inherited environment says "already handed off"
    // and points WAYLAND_DISPLAY at the helper's private socket. Only this browser
    // process holds the Wayland connection, and it is established by now — so restore
    // the parent environment immediately, before anything else can spawn a child.
    // Otherwise every mid-run child (crash-relaunch, opened terminal, updater) would
    // inherit a display that dies with this process and a marker that skips the
    // handoff.
    if (isLayerShellChildProcess) restoreLayerShellParentEnv();

    installSystemShutdownHandlers({
      powerMonitor,
      onShutdownRequested: quitForSystemShutdown,
      onForceExit: (signal) => exitForSystemShutdown(`repeated ${signal}`),
      log,
    });

    startSmokeTestTimeout();

    // An AppImage update writes a new versioned filename and deletes the old one, which leaves any
    // autostart entry written before the update pointing at a path that no longer exists. Nothing
    // reported it: the widget just stopped appearing at login. Repair it here, once the executable
    // path for this run is known, so surviving an update costs the user nothing.
    if (
      process.platform === 'linux' &&
      app.isPackaged &&
      !IS_DEV_MODE &&
      !IS_SMOKE_TEST_MODE &&
      !IS_ISOLATED_PROFILE
    ) {
      try {
        ensureAppImageDesktopEntry({ iconPath: getAppIconPath(__dirname) });
      } catch (error) {
        log.warn('Could not create the AppImage launcher:', error?.message || error);
      }
      try {
        // The command Settings tells Sway, niri and river users to bind, which outlasts updates.
        ensureAppImageCommandLink();
      } catch (error) {
        log.warn('Could not link the AppImage command:', error?.message || error);
      }
      try {
        repairStaleAppImageLaunchers({
          onError: (file, error) =>
            log.warn(`Could not repair launcher ${file}:`, error?.message || error),
        }).forEach((file) => {
          log.info(`Repaired a menu launcher that named a deleted AppImage: ${file}`);
        });
      } catch (error) {
        log.warn('Could not scan AppImage launchers:', error?.message || error);
      }
      // Also adopts an entry left under an older file name; see src/login-item.cjs.
      loginItem.repairOnStartup();
    }

    installApplicationMenu(Menu, process.platform, {
      isDev: IS_DEV_MODE,
      // Cmd+M on macOS: the main window hides as its minimize button does; a pin has nothing to do.
      onMinimize: (browserWindow) => {
        if (browserWindow && browserWindow === mainWindow) minimizeMainWindow();
      },
    });
    protectAutoHideDuringMenu(Menu.getApplicationMenu());
    // The first use of the session starts Chromium's spell checker, which downloads a dictionary
    // unless this runs before control returns to the event loop. See src/spell-checker.cjs.
    try {
      turnOffSpellChecker(session.defaultSession);
    } catch (error) {
      log.warn('Could not turn off the spell checker:', error?.message || error);
    }
    installSessionPermissionPolicy(session.defaultSession, {
      rendererEntryPath: path.join(__dirname, 'index.html'),
      isTrustedWebContents: isTrustedAppWebContents,
    });

    // Set app ID for Windows (helps with icon caching and taskbar behavior)
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.github.robertg761.hadesktopwidget');
    }

    // skipTaskbar is a no-op on macOS, so hiding the Dock icon is what gives this
    // tray-controlled widget the same treatment there. The application menu installed above
    // must stay: it is what keeps the Cmd+C/V/Q accelerators working for an app that no
    // longer shows a menu bar of its own.
    if (process.platform === 'darwin') {
      app.dock?.hide();
    }

    loadConfig({ deferSecureStorage: true });
    if (process.platform === 'linux') {
      omarchyThemeWatcher = createOmarchyThemeWatcher({
        onChange: () => {
          applyNativeThemeSource();
          if (mainWindow && !mainWindow.isDestroyed()) pushConfigToRenderer();
          desktopPinWindows.forEach((_window, id) => sendDesktopPinUpdate(id));
        },
      });
    }
    applyNativeThemeSource();
    watchSystemColorScheme();
    startOmarchyBarIntegration();
    enableDevelopmentClimateDemo();
    startDevLiveReloadWatchers();

    // Camera proxy: ha://camera/<entityId> (snapshot) and ha://camera_stream/<entityId> (MJPEG)
    try {
      protocol.handle(
        'ha',
        createHaProtocolHandler({
          getConfig: () => config,
          getHaUrl: getActiveHomeAssistantUrl,
          fetchStream: (url, options) => net.fetch(url, options),
          fetchBinary: createElectronNetBinaryFetcher(net),
          fetchExternalBinary: createPinnedDnsBinaryFetcher(),
          isAllowedHlsProxyPath,
          log,
        })
      );
    } catch (error) {
      log.error('Failed to register ha:// protocol', error);
      if (IS_SMOKE_TEST_MODE) {
        finishSmokeTest(false, `Failed to register ha:// protocol: ${error.message}`);
        return;
      }
    }

    const startWindow = () => {
      createWindow();
      setupAutoUpdates();
      setupUsagePing();
      schedulePostWindowStartupTasks();
    };
    // Only restoring a persistent monitor preference needs the background inventory.
    // New and Automatic configurations can open while discovery is still running.
    if (config.windowDisplay?.persistentId) {
      return ensureDisplayIdentities()
        .catch((error) => {
          log.warn('Starting without complete monitor identities:', error.message);
        })
        .then(startWindow);
    }
    startWindow();
  })
  .catch((error) => {
    log.error('Application startup failed:', error);
    finishSmokeTest(false, error?.message || String(error));
    // A late failure (after the window is up) leaves a working widget, which is better kept.
    if (IS_SMOKE_TEST_MODE || (mainWindow && !mainWindow.isDestroyed())) return;
    // The single-instance lock is already held. Staying alive without a window would turn every
    // relaunch into a hand-off to this dead process, so say what happened and let go of it.
    try {
      dialog.showErrorBox(
        mainT('HA Desktop Widget could not start'),
        mainT('Something went wrong while starting the widget: {{error}}', {
          error: error?.message || String(error),
        })
      );
    } catch (dialogError) {
      log.warn('Could not show the startup failure:', dialogError?.message || dialogError);
    }
    app.exit(1);
  });

// The window learns whether it is drawn on the CPU from its config, so a change is sent when
// Chromium reports it: its first report on a machine without a working GPU, or the GPU process
// giving up later. Every config before the first report said no, so a GPU machine sends nothing.
let lastSoftwareRendering = false;
app.on('gpu-info-update', () => {
  gpuInfoReported = true;
  const softwareRendering = rendersInSoftware();
  if (softwareRendering === lastSoftwareRendering) return;
  lastSoftwareRendering = softwareRendering;
  pushConfigToRenderer();
});

// XWayland cannot render at all on some machines (a driver stack where Chromium's GPU process
// dies on startup), and the widget would then simply never appear. Rather than leave the user
// with an invisible window, fall back to the native Wayland backend and say so.
const FORCED_X11_GPU_CRASH_LIMIT = 2;
const FORCED_X11_FALLBACK_WINDOW_MS = 20000;
let forcedX11GpuCrashes = 0;
let forcedX11FallbackStarted = false;
let reportedForcedX11RenderFailure = false;
app.on('child-process-gone', (_event, details) => {
  if (!forcedX11Ozone || details?.type !== 'GPU' || forcedX11FallbackStarted) return;
  forcedX11GpuCrashes += 1;

  // Only repeated crashes right after startup mean XWayland cannot render here. A crash later
  // on is ordinary GPU flakiness that Chromium recovers from by itself.
  const duringStartup = Date.now() - processStartedAt <= FORCED_X11_FALLBACK_WINDOW_MS;
  if (!duringStartup || forcedX11GpuCrashes < FORCED_X11_GPU_CRASH_LIMIT) {
    if (!reportedForcedX11RenderFailure) {
      reportedForcedX11RenderFailure = true;
      log.warn(
        `The GPU process exited (${details.reason}) while the widget was running through XWayland.`
      );
    }
    return;
  }

  forcedX11FallbackStarted = true;
  log.error(
    `The GPU process could not start under XWayland (${details.reason}); relaunching on the native ` +
      'Wayland backend. The widget will work, but it will forget its position whenever it is hidden.'
  );

  // Remember the verdict so later starts skip the attempt instead of paying for it every time.
  // Deleting this file makes the widget try XWayland again, e.g. after a driver update.
  try {
    fs.writeFileSync(
      XWAYLAND_UNAVAILABLE_MARKER_PATH,
      `XWayland could not render on this machine (GPU process ${details.reason}).\n` +
        'Delete this file to let the widget try XWayland again, which is what lets it keep its\n' +
        'position when hidden. Background:\n' +
        'https://github.com/Robertg761/HA-Desktop-Widget/blob/main/docs/linux-wayland-notes.md\n'
    );
    log.info(`Recorded the XWayland failure at ${XWAYLAND_UNAVAILABLE_MARKER_PATH}`);
  } catch (error) {
    log.warn(
      'Failed to record the XWayland failure; it will be retried next start:',
      error.message
    );
  }
  // The explicit platform argument is also what stops the relaunched instance from forcing
  // XWayland again, so this cannot loop.
  app.relaunch(getRelaunchOptions({ extraArgs: ['--ozone-platform=wayland'] }));
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  // Opened again while the Applications question is still up, perhaps behind another window:
  // there is no config to build a window from yet, and the question is what to bring forward.
  if (!config) {
    try {
      app.focus({ steal: true });
    } catch (error) {
      log.warn('Failed to bring the app to the front:', error?.message || error);
    }
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  } else if (!mainWindow.isVisible() && !mainWindowReveal.isPending()) {
    // Opening the app again from Finder, Launchpad or Spotlight while it runs sends this event, not
    // 'second-instance'. A widget hidden to the tray (Cmd+W, minimize, hide on blur) is still
    // hidden, and the Dock icon is gone, so this is the only thing that can bring it back.
    showMainWindowFromTray();
  }
  syncDesktopPinWindowsWithConfig();
  syncTrayEntitiesWithConfig();
});
