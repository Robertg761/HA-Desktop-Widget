/** Build the tray, entity icons and menus and coordinate the Omarchy bar. */
const { app, Menu, Tray, shell, nativeImage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const log = require('electron-log');
const pkg = require('../../package.json');
const { isHyprland } = require('../linux-desktop.cjs');
const { watchForStatusNotifierWatcher } = require('../linux-tray-host.cjs');
const {
  OMARCHY_BAR_PLUGIN_ID,
  buildOmarchyBarStatus,
  buildOmarchyBarStrings,
  createOmarchyBarPublisher,
  createOmarchyBarCommandServer,
  getOmarchyBarPaths,
  installOmarchyBarPluginFiles,
  isAllowedOmarchyBarAction,
  isOmarchyShellInstalled,
  readOmarchyBarEntry,
  rememberOmarchyBarLaunch,
  resolveOmarchyBarEntities,
  updateInstalledOmarchyBarPlugin,
} = require('../omarchy-bar.cjs');
const {
  normalizeEntityId: normalizeTrayEntityId,
  normalizeTrayEntitiesConfig,
} = require('../tray-entities.cjs');
const {
  buildTrayQuickAccessMenuItems,
  sanitizeTrayQuickAccessItems,
} = require('../tray-quick-access.cjs');
const { formatWindowDisplayLabel } = require('../window-display.cjs');

function createTrayController(runtime) {
  const {
    IS_ISOLATED_PROFILE,
    omarchyBarTiles,
    omarchyBarIcons,
    LIVE_TRAY_VALUES_ENABLED,
    IS_DEV_MODE,
    IS_SMOKE_TEST_MODE,
    IS_SOURCE_DEV_RUN,
    serverRegistry,
    isLayerShellChildProcess,
    layerShellPositionFilePath,
    APP_DISPLAY_NAME,
    usesCompositorOwnedPlacement,
    trayEntityIcons,
    trayEntityTicker,
    configStore,
    runSerializedConfigMutation,
    layerShellRaiser,
    placeLayerWindow,
    refreshLayerShellMonitors,
    windowAutoHide,
    pinWindowIds,
    hasConfiguredDesktopPins,
    trayQuickActions,
    hasConfiguredGlobalHotkeys,
    mainT,
    maybeFinishSmokeTest,
    sendDesktopPinUpdate,
    showMainWindowFromTray,
    toggleRaisedLayerWidget,
    hideMainWindowToTray,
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
    runTrayUpdateCheck,
    appRoot,
  } = runtime;

  const OMARCHY_BAR_PENDING_ACTION_MS = 60000;

  // Listens for the bar's clicks and control changes; null while the integration is off.
  let omarchyBarCommandServer = null;

  let omarchyBarEntry = { present: false, entities: null, barEntities: null };

  function getTrayEntityDisplayName(entityId) {
    const customName =
      runtime.config?.trayEntities?.[entityId]?.label ||
      runtime.config?.customEntityNames?.[entityId];
    return typeof customName === 'string' && customName.trim() ? customName.trim() : entityId;
  }

  // Windows reports a double-click on a tray icon as click, double-click, click, so a toggle on every
  // click would show the widget and hide it again a moment later. Windows' own double-click time is
  // 500 ms unless the user changed it.
  const TRAY_DOUBLE_CLICK_GUARD_MS = 500;

  let lastTrayToggleAt = Number.NEGATIVE_INFINITY;

  function isTrayDoubleClickEcho(now = Date.now()) {
    if (process.platform !== 'win32') return false;
    const echo = now - lastTrayToggleAt < TRAY_DOUBLE_CLICK_GUARD_MS;
    if (!echo) lastTrayToggleAt = now;
    return echo;
  }

  function toggleMainWindowFromTrayEntity({ fromTrayClick = false, trayBounds } = {}) {
    if (fromTrayClick && isTrayDoubleClickEcho()) return;
    // A tray click may arrive after its focus transfer has already hidden us.
    // Explicit menu commands always act on the current visibility.
    const recentlyHidden = windowAutoHide.consumeTrayDismissal(
      fromTrayClick ? trayBounds : undefined
    );
    if (fromTrayClick && recentlyHidden) return;
    if (fromTrayClick && isLayerShellChildProcess) {
      toggleRaisedLayerWidget();
      return;
    }
    if (runtime.mainWindow?.isVisible()) {
      hideMainWindowToTray();
    } else {
      showMainWindowFromTray();
    }
  }

  function buildTrayEntityContextMenu(entityId) {
    const menu = Menu.buildFromTemplate([
      { label: getTrayEntityDisplayName(entityId), enabled: false },
      { type: 'separator' },
      { label: mainT('Show/Hide'), click: () => toggleMainWindowFromTrayEntity() },
      {
        label: mainT('Remove from Tray'),
        click: () => {
          void runSerializedConfigMutation(() => setTrayEntityInternal(entityId, false))
            .then((result) => {
              if (result?.success === false) {
                log.warn(`Tray entity removal failed: ${result.error}`);
              }
            })
            .catch((error) => {
              log.warn('Tray entity removal failed:', error.message);
            });
        },
      },
    ]);
    return protectAutoHideDuringMenu(menu);
  }

  // Each tray entity is its own Tray. The renderer draws the value label (it has the canvas and
  // the live state map) and main only swaps the image, so the icon starts as the app icon and
  // becomes a value once the renderer answers `tray-entities-refresh-needed`.
  function createTrayEntityIcon(entityId) {
    const usesTitle = process.platform === 'darwin';
    const trayIcon = new Tray(usesTitle ? nativeImage.createEmpty() : resolveTrayIcon());
    trayIcon.setToolTip(getTrayEntityDisplayName(entityId));
    if (usesTitle) trayIcon.setTitle('…');
    if (!usesTitle) {
      trayIcon.on('click', (_event, trayBounds) =>
        toggleMainWindowFromTrayEntity({ fromTrayClick: true, trayBounds })
      );
    }
    trayIcon.setContextMenu(buildTrayEntityContextMenu(entityId));
    return trayIcon;
  }

  function invalidateHaConnectionState(status) {
    runtime.latestHaConnectionState = status;
    invalidateTrayEntityIcons();
    if (status !== 'connected' && trayQuickAccessItems.length) {
      trayQuickAccessItems = [];
      trayQuickAccessSignature = '';
      refreshTrayMenu();
    }
    runtime.omarchyBarPublisher?.update();
    pinWindowIds().forEach((entityId) => {
      sendDesktopPinUpdate(entityId, { type: 'connection' });
    });
  }

  function invalidateTrayEntityIcons() {
    trayEntityTicker.clear();
    trayEntityIcons.forEach((trayIcon, entityId) => {
      if (trayIcon.isDestroyed?.()) return;
      try {
        trayIcon.setToolTip(`${getTrayEntityDisplayName(entityId)}: ${mainT('Offline')}`);
        if (process.platform === 'darwin') {
          const label = runtime.config?.trayEntities?.[entityId]?.label;
          trayIcon.setTitle(`${label ? `${label}: ` : ''}${mainT('Offline')}`);
        } else {
          trayIcon.setImage(resolveTrayIcon());
        }
      } catch (error) {
        log.debug('Could not clear stale tray value:', error.message);
      }
    });
  }

  function requestTrayEntityIconRefresh(reconnect = false) {
    if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) return;
    runtime.mainWindow.webContents.send('tray-entities-refresh-needed', { reconnect });
  }

  function destroyTrayEntityIcon(trayIcon) {
    try {
      if (trayIcon && !trayIcon.isDestroyed?.()) trayIcon.destroy();
    } catch (error) {
      log.debug('Failed to destroy tray entity icon:', error.message);
    }
  }

  function destroyTrayEntityIcons() {
    trayEntityTicker.clear();
    trayEntityIcons.forEach((trayIcon) => destroyTrayEntityIcon(trayIcon));
    trayEntityIcons.clear();
  }

  function syncTrayEntitiesWithConfig() {
    if (runtime.isQuitting || !app.isReady()) return;
    const desired = LIVE_TRAY_VALUES_ENABLED
      ? normalizeTrayEntitiesConfig(runtime.config?.trayEntities)
      : {};
    trayEntityTicker.reconcile(Object.keys(desired));
    let created = false;

    Array.from(trayEntityIcons.keys()).forEach((entityId) => {
      if (desired[entityId]) return;
      destroyTrayEntityIcon(trayEntityIcons.get(entityId));
      trayEntityIcons.delete(entityId);
    });

    Object.keys(desired).forEach((entityId) => {
      const existing = trayEntityIcons.get(entityId);
      if (existing && !existing.isDestroyed?.()) {
        // The context menu shows the display name, which may have been renamed.
        existing.setContextMenu(buildTrayEntityContextMenu(entityId));
        return;
      }
      try {
        trayEntityIcons.set(entityId, createTrayEntityIcon(entityId));
        created = true;
      } catch (error) {
        log.warn(`Failed to create tray icon for ${entityId}:`, error.message);
      }
    });

    if (created) requestTrayEntityIconRefresh();
  }

  function applyTrayEntityIconPayload(trayIcon, payload) {
    if (payload.tooltip) trayIcon.setToolTip(payload.tooltip);
    if (process.platform === 'darwin') {
      trayIcon.setTitle(payload.label || '', { fontType: 'monospacedDigit' });
      return;
    }
    if (!payload.representations.length) return;
    const image = nativeImage.createEmpty();
    payload.representations.forEach(({ scaleFactor, dataURL }) => {
      image.addRepresentation({ scaleFactor, dataURL });
    });
    if (image.isEmpty()) return;
    trayIcon.setImage(image);
  }

  async function setTrayEntityInternal(entityId, enabled) {
    if (enabled && !LIVE_TRAY_VALUES_ENABLED) {
      return { success: false, error: 'Live tray values are turned off in this build.' };
    }
    const normalizedEntityId = normalizeTrayEntityId(entityId);
    if (!normalizedEntityId) {
      return { success: false, error: 'Invalid entity ID' };
    }

    const nextTrayEntities = normalizeTrayEntitiesConfig(runtime.config.trayEntities);
    const existed = !!nextTrayEntities[normalizedEntityId];
    if (!!enabled === existed) {
      return { success: true, shown: existed, changed: false };
    }
    if (enabled) {
      nextTrayEntities[normalizedEntityId] = {};
    } else {
      delete nextTrayEntities[normalizedEntityId];
    }

    const persistence = await configStore.apply(
      (current) => {
        current.trayEntities = nextTrayEntities;
      },
      { origin: 'tray-entities' }
    );
    if (!persistence.success) {
      return { success: false, error: `Failed to save tray entity: ${persistence.error}` };
    }

    const { runtimeWarnings } = persistence;
    return {
      success: true,
      shown: !!enabled,
      changed: true,
      ...(runtimeWarnings.length ? { runtimeWarnings } : {}),
    };
  }

  function protectAutoHideDuringMenu(menu) {
    menu.items?.forEach((item) => {
      if (item.submenu) protectAutoHideDuringMenu(item.submenu);
    });
    let resume = null;
    menu.on('menu-will-show', () => {
      if (!resume) resume = windowAutoHide.suspend();
    });
    menu.on('menu-will-close', () => {
      resume?.();
      resume = null;
    });
    return menu;
  }

  let trayQuickAccessItems = [];

  let trayQuickAccessSignature = '';

  function serverMenuItems() {
    const { activeId, servers } = serverRegistry.snapshot();
    if (servers.length < 2) return [];
    return [
      {
        label: mainT('Servers'),
        submenu: servers.map(({ id, name }) => ({
          label: name.replaceAll('&', '&&'),
          type: 'radio',
          checked: activeId === id,
          click: () => void manageServer({ action: 'switch', id }),
        })),
      },
    ];
  }

  function buildTrayContextMenu() {
    const quickAccessItems =
      typeof buildTrayQuickAccessMenuItems === 'function'
        ? buildTrayQuickAccessMenuItems(trayQuickAccessItems, {
            t: mainT,
            onTrigger: (entityId) => {
              if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
                runtime.mainWindow.webContents.send('tray-quick-access-action', { entityId });
              }
              // Electron ticks a checkbox item itself when it is clicked. Build the menu again from
              // what the renderer last published, so a toggle that fails does not stay ticked.
              refreshTrayMenu();
            },
          })
        : [];
    const menu = Menu.buildFromTemplate([
      {
        label: mainT('Show/Hide'),
        click: () => toggleMainWindowFromTrayEntity(),
      },
      ...serverMenuItems(),
      ...(quickAccessItems.length ? [...quickAccessItems, { type: 'separator' }] : []),
      {
        label: mainT('Always on Top'),
        type: 'checkbox',
        // A desktop layer cannot be kept on top; Settings disables the same option there.
        enabled: !isLayerShellChildProcess,
        checked: !isLayerShellChildProcess && runtime.config.alwaysOnTop,
        click: (menuItem) => {
          // The menu is built once, so the check mark can be stale (Settings changed the option since)
          // and the click would then ask for what is already set. A click flips the current setting.
          const requestedValue = !runtime.config.alwaysOnTop;
          void runSerializedConfigMutation(async () => {
            const previousValue = !!runtime.config.alwaysOnTop;
            runtime.config.alwaysOnTop = requestedValue;
            runtime.previewAlwaysOnTop = null;
            applyAlwaysOnTopPreference();
            const persistence = await configStore.apply(null, { origin: 'local' });
            if (!persistence.success) {
              runtime.config.alwaysOnTop = previousValue;
              applyAlwaysOnTopPreference();
              log.warn(`Failed to save tray always-on-top setting: ${persistence.error}`);
            }
            // Electron flips the clicked item by the mark it displayed, which a stale menu had wrong,
            // so after a save or a failed one the item and the next menu show what the setting is.
            menuItem.checked = !!runtime.config.alwaysOnTop;
            refreshTrayMenu();
          }).catch((error) => {
            log.warn('Failed to apply tray always-on-top setting:', error.message);
          });
        },
      },
      {
        label: mainT('Reset Position'),
        // In layer-shell mode the position is the helper's saved margins (written
        // when the widget is dragged); resetting means deleting that file and
        // relaunching so the helper starts from the configured defaults.
        enabled: !runtime.docked && (!usesCompositorOwnedPlacement || isLayerShellChildProcess),
        click: () => {
          if (isLayerShellChildProcess) {
            if (isHyprland()) {
              void runSerializedConfigMutation(async () => {
                const previous = runtime.config.layerPositions;
                runtime.config.layerPositions = { ...previous, main: {} };
                const persistence = await configStore.apply(null, { origin: 'local' });
                if (!persistence.success) {
                  runtime.config.layerPositions = previous;
                  return;
                }
                placeLayerWindow(runtime.mainWindow);
              }).catch((error) => log.warn('Failed to reset desktop position:', error.message));
              return;
            }
            try {
              fs.rmSync(layerShellPositionFilePath, { force: true });
            } catch (error) {
              log.warn('Failed to remove the saved layer-shell position:', error.message);
              return;
            }
            restartApplication().catch((error) => {
              log.warn('Failed to restart after resetting the position:', error.message);
            });
            return;
          }
          if (usesCompositorOwnedPlacement) return;
          void runSerializedConfigMutation(async () => {
            const previousPosition = runtime.config.windowPosition;
            const previousSize = runtime.config.windowSize;
            const previousDisplay = runtime.config.windowDisplay;
            const defaultBounds = getDefaultMainWindowBounds();
            const position = { x: defaultBounds.x, y: defaultBounds.y };
            runtime.config.windowPosition = position;
            runtime.config.windowSize = clampToMinimumWindowSize(defaultBounds);
            if (runtime.config.windowDisplay) {
              runtime.config.windowDisplay = {
                ...runtime.config.windowDisplay,
                offset: { x: 100, y: 100 },
              };
            }
            const persistence = await configStore.apply(null, { origin: 'local' });
            if (!persistence.success) {
              runtime.config.windowPosition = previousPosition;
              runtime.config.windowSize = previousSize;
              runtime.config.windowDisplay = previousDisplay;
              log.warn(`Failed to save reset window position: ${persistence.error}`);
              return;
            }
            if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
              runtime.mainWindow.setBounds({ ...position, ...runtime.config.windowSize });
            }
          }).catch((error) => {
            log.warn('Failed to reset window position:', error.message);
          });
        },
      },
      // A layer surface cannot be dragged between monitors, so moving it is a
      // config choice plus a relaunch. Shown only when the helper answered the
      // monitor query — an old or wedged helper degrades to no menu item.
      ...(!usesCompositorOwnedPlacement
        ? [
            {
              label: mainT('Move to Monitor'),
              submenu: [
                {
                  label: mainT('Automatic'),
                  type: 'radio',
                  checked: !runtime.config.windowDisplay,
                  click: () => applyWindowDisplayChoice(''),
                },
                ...getWindowDisplaySettings().displays.map((display) => ({
                  label: formatWindowDisplayLabel(display, mainT),
                  type: 'radio',
                  checked: getWindowDisplaySettings().selectedId === display.id,
                  enabled: display.available,
                  click: () => applyWindowDisplayChoice(display.id),
                })),
              ],
            },
          ]
        : []),
      ...(layerShellRaiser && runtime.layerShellMonitors.length
        ? [
            {
              label: mainT('Move to Monitor'),
              submenu: [
                {
                  label: mainT('Automatic'),
                  type: 'radio',
                  checked: !String(runtime.config.layerShellOutputName || '').trim(),
                  click: () => applyLayerShellMonitorChoice(''),
                },
                ...runtime.layerShellMonitors.map((monitor) => ({
                  label: monitor.description || monitor.name,
                  type: 'radio',
                  checked:
                    String(runtime.config.layerShellOutputName || '').trim() === monitor.name,
                  click: () => applyLayerShellMonitorChoice(monitor.name),
                })),
              ],
            },
          ]
        : []),
      ...(runtime.omarchyBarPublisher && !omarchyBarEntry.present
        ? [{ label: mainT('Add to Omarchy Bar'), click: () => void addOmarchyBarPlugin() }]
        : []),
      { type: 'separator' },
      // For a screen share or a game: until unticked or the widget restarts, never saved.
      ...trayQuickActions.menuItems({
        t: mainT,
        hasPins: hasConfiguredDesktopPins(),
        hasHotkeys: hasConfiguredGlobalHotkeys(),
      }),
      { type: 'separator' },
      // Debugging commands for people running from source; a release menu has no use for them, and
      // Reload would leave the widget disconnected until the next start.
      ...(!app.isPackaged || IS_DEV_MODE
        ? [
            {
              label: mainT('DevTools'),
              click: () => {
                if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
                  runtime.mainWindow.webContents.openDevTools({ mode: 'detach' });
                }
              },
            },
            {
              label: mainT('Reload'),
              click: () => {
                if (runtime.mainWindow && !runtime.mainWindow.isDestroyed())
                  runtime.mainWindow.reload();
              },
            },
            { type: 'separator' },
          ]
        : []),
      {
        label: mainT('Open Settings'),
        click: () => {
          showMainWindowFromTray();
          if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
            runtime.mainWindow.webContents.send('open-settings');
          }
        },
      },
      {
        label: mainT('Check for Updates'),
        click: () => {
          void runTrayUpdateCheck();
        },
      },
      {
        label: mainT('Report Issue'),
        click: () => {
          const url =
            (pkg && pkg.bugs && pkg.bugs.url) || (pkg && pkg.homepage) || 'https://github.com/';
          shell.openExternal(url);
        },
      },
      {
        // The heart is outside the translation so every language keeps it.
        label: mainT('Support Development') + ' \u2665',
        click: () => {
          showMainWindowFromTray();
          if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
            runtime.mainWindow.webContents.send('open-support-development');
          }
        },
      },
      { type: 'separator' },
      {
        // The way out when the widget is stuck. Keeps the widget shown or hidden as it was, and
        // brings back pins and hotkeys switched off above.
        label: mainT('Restart Widget'),
        click: () => {
          restartApplication().catch((error) => {
            log.warn('Failed to restart from the tray:', error.message);
          });
        },
      },
      {
        label: mainT('Quit'),
        click: () => {
          runtime.isQuitting = true;
          app.quit();
        },
      },
    ]);
    return protectAutoHideDuringMenu(menu);
  }

  function getOmarchyBarEntities() {
    if (!runtime.omarchyBarPublisher || !omarchyBarEntry.present)
      return { panel: [], bar: [], all: [] };
    return resolveOmarchyBarEntities(omarchyBarEntry, runtime.config, mainT);
  }

  /** What the bar should tell the user to fix, when the widget cannot fix it by itself. */
  function getOmarchyBarIssue() {
    const keyringLocked =
      runtime.config?.homeAssistant?.oauthLastErrorCode === 'OAUTH_KEYRING_UNAVAILABLE' ||
      runtime.config?.tokenResetReason === 'encryption_unavailable';
    return keyringLocked ? 'keyring' : '';
  }

  /** The command the bar plugin runs to reach this widget, or null to use its default. */
  function getOmarchyBarLaunchArgv() {
    if (process.env.APPIMAGE) return [process.env.APPIMAGE];
    return app.isPackaged ? [process.execPath] : null;
  }

  function readOmarchyBarShellEntry() {
    try {
      return readOmarchyBarEntry(fs.readFileSync(getOmarchyBarPaths().shellConfig, 'utf8'));
    } catch {
      return { present: false, entities: null, barEntities: null };
    }
  }

  function refreshOmarchyBarEntry() {
    const next = readOmarchyBarShellEntry();
    if (JSON.stringify(next) === JSON.stringify(omarchyBarEntry)) return;
    const wasPresent = omarchyBarEntry.present;
    omarchyBarEntry = next;
    // The renderer publishes the states of whatever the bar now asks for.
    pushConfigToRenderer();
    runtime.omarchyBarPublisher?.update();
    if (wasPresent !== next.present && runtime.tray && !runtime.tray.isDestroyed?.()) createTray();
  }

  /**
   * Publish status for the Omarchy 4 bar plugin while the Omarchy shell is installed. An isolated
   * profile or a run from source stays out of it: it would take over the bar's socket and overwrite
   * the status of the user's real widget, and delete both when it exits.
   */
  function startOmarchyBarIntegration() {
    if (
      process.platform !== 'linux' ||
      IS_SMOKE_TEST_MODE ||
      IS_ISOLATED_PROFILE ||
      IS_SOURCE_DEV_RUN
    )
      return;
    if (!isOmarchyShellInstalled()) return;
    const paths = getOmarchyBarPaths();
    try {
      if (
        updateInstalledOmarchyBarPlugin({
          sourceDir: getBundledOmarchyBarPluginDir(),
          pluginDir: paths.pluginDir,
        })
      ) {
        log.info('Updated the Omarchy bar plugin to the version bundled with this widget');
      }
    } catch (error) {
      log.warn('Could not update the Omarchy bar plugin:', error.message);
    }
    try {
      rememberOmarchyBarLaunch({ launchFile: paths.launchFile, launch: getOmarchyBarLaunchArgv() });
    } catch (error) {
      log.warn('Could not save the Omarchy bar launch command:', error.message);
    }
    omarchyBarEntry = readOmarchyBarShellEntry();
    // Listening before the first status write, so a bar that sees the widget running can connect.
    omarchyBarCommandServer = createOmarchyBarCommandServer({
      socketPath: paths.socket,
      log,
      onRequest: handleOmarchyBarEntityAction,
    });
    runtime.omarchyBarPublisher = createOmarchyBarPublisher({
      statusFile: paths.statusFile,
      log,
      getStatus: () =>
        buildOmarchyBarStatus({
          connection: runtime.latestHaConnectionState,
          tiles: omarchyBarTiles,
          icons: omarchyBarIcons,
          entities: getOmarchyBarEntities(),
          launch: getOmarchyBarLaunchArgv(),
          issue: getOmarchyBarIssue(),
          strings: buildOmarchyBarStrings(mainT),
          customNames: runtime.config?.customEntityNames,
        }),
    });
    if (!runtime.omarchyBarPublisher) {
      omarchyBarCommandServer?.stop();
      omarchyBarCommandServer = null;
      return;
    }
    fs.watchFile(paths.shellConfig, { interval: 2000, persistent: false }, refreshOmarchyBarEntry);
  }

  function stopOmarchyBarIntegration() {
    if (!runtime.omarchyBarPublisher) return;
    fs.unwatchFile(getOmarchyBarPaths().shellConfig, refreshOmarchyBarEntry);
    omarchyBarCommandServer?.stop();
    omarchyBarCommandServer = null;
    runtime.omarchyBarPublisher.stop();
    runtime.omarchyBarPublisher = null;
  }

  /**
   * Deliver a bar request this process was started with, once connected and holding the entity's
   * tile. Dropped after a minute so a slow start never acts on something unexpectedly.
   */
  function deliverPendingOmarchyBarAction(now = Date.now()) {
    const pending = runtime.pendingOmarchyBarAction;
    if (!pending) return;
    if (now - pending.requestedAt > OMARCHY_BAR_PENDING_ACTION_MS) {
      runtime.pendingOmarchyBarAction = null;
      return;
    }
    if (runtime.latestHaConnectionState !== 'connected' || !omarchyBarTiles.has(pending.entityId))
      return;
    runtime.pendingOmarchyBarAction = null;
    handleOmarchyBarEntityAction(pending);
  }

  /**
   * A request from the Omarchy bar's panel, through its socket or the command line: a click on a
   * tile (primary), the widget's controls dialog for it (controls), or a change made in the panel's
   * own controls popup (set). Each does what the same thing does on the widget's own tile. A request
   * that opens one of the widget's dialogs brings the widget up first, so the dialog is in view.
   */
  function handleOmarchyBarEntityAction(request) {
    const tile = omarchyBarTiles.get(request?.entityId);
    if (!isAllowedOmarchyBarAction(request, getOmarchyBarEntities(), tile)) {
      log.warn(
        `Ignoring an Omarchy bar request for ${request?.entityId}, which its tile cannot do`
      );
      return;
    }
    if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) return;
    if (request.kind === 'set') {
      runtime.mainWindow.webContents.send('omarchy-bar-entity-action', {
        entityId: request.entityId,
        kind: 'set',
        command: request.command,
        value: request.value,
      });
      return;
    }
    if (request.kind === 'controls' || tile.action === 'dialog') showMainWindowFromTray();
    runtime.mainWindow.webContents.send('omarchy-bar-entity-action', {
      entityId: request.entityId,
      kind: request.kind,
    });
  }

  function getBundledOmarchyBarPluginDir() {
    return app.isPackaged
      ? path.join(process.resourcesPath, 'omarchy-plugin')
      : path.join(appRoot, 'omarchy-plugin');
  }

  /** Tray action: copy the bundled plugin into Omarchy and place it in the bar. */
  async function addOmarchyBarPlugin() {
    const omarchyBin = path.join(process.env.OMARCHY_PATH || '/usr/share/omarchy', 'bin');
    const env = { ...process.env, PATH: `${omarchyBin}:${process.env.PATH || ''}` };
    const run = (command, args) =>
      new Promise((resolve, reject) => {
        require('child_process').execFile(
          path.join(omarchyBin, command),
          args,
          { env, timeout: 15000 },
          (error, _stdout, stderr) =>
            error ? reject(new Error(String(stderr || error.message).trim())) : resolve()
        );
      });
    try {
      installOmarchyBarPluginFiles({
        sourceDir: getBundledOmarchyBarPluginDir(),
        pluginDir: getOmarchyBarPaths().pluginDir,
      });
      await run('omarchy-shell', ['shell', 'rescanPlugins']);
      await run('omarchy-plugin-enable', [OMARCHY_BAR_PLUGIN_ID]);
      log.info('Added the Home Assistant widget to the Omarchy bar');
      refreshOmarchyBarEntry();
    } catch (error) {
      log.warn('Could not add the Omarchy bar plugin:', error.message);
      dialog.showErrorBox(mainT('Could not add Home Assistant to the Omarchy bar'), error.message);
    }
  }

  /**
   * A Wayland bar that starts after the widget at login never sees its tray icon, because
   * Electron falls back to an XEmbed icon that no Wayland bar shows. Recreate the icons once a
   * StatusNotifier host turns up; see src/linux-tray-host.cjs.
   */
  function startTrayHostWatch() {
    runtime.trayHostWatch?.stop();
    const watch = watchForStatusNotifierWatcher({
      log,
      getExpectedItemCount: () =>
        1 + Array.from(trayEntityIcons.values()).filter((icon) => !icon.isDestroyed?.()).length,
      onAppeared: () => {
        runtime.trayHostWatch = null;
        runtime.trayHostMissing = false;
        // The bar claims the watcher name before its host registers; give it a moment.
        setTimeout(() => {
          if (runtime.isQuitting || !runtime.tray) return;
          log.info('StatusNotifier host appeared; recreating tray icons');
          if (!runtime.tray.isDestroyed?.()) runtime.tray.destroy();
          runtime.tray = null;
          destroyTrayEntityIcons();
          createTray();
          syncTrayEntitiesWithConfig();
        }, 1000);
      },
    });
    runtime.trayHostWatch = watch;
    // `ready` resolves true when no host owns the watcher name yet; onAppeared clears that again.
    watch.ready.then((watcherMissing) => {
      if (watcherMissing) runtime.trayHostMissing = true;
    });
  }

  /**
   * The notification-area icon is drawn at exactly the size Windows shows it for the display's
   * scaling, so it is drawn again when that scaling changes (a new monitor, a DPI setting).
   */
  function refreshTrayIconForDisplayScale() {
    if (
      process.platform !== 'win32' ||
      runtime.isQuitting ||
      !runtime.tray ||
      runtime.tray.isDestroyed?.()
    )
      return;
    try {
      runtime.tray.setImage(resolveTrayIcon());
    } catch (error) {
      log.debug('Could not refresh the tray icon after a display change:', error.message);
    }
  }

  /** Rebuild the tray menu so its check marks and labels follow the current settings. */
  function refreshTrayMenu() {
    if (runtime.tray && !runtime.tray.isDestroyed?.() && !runtime.isQuitting) createTray();
  }

  function createTray() {
    log.info('Creating system tray icon');
    if (!runtime.tray || runtime.tray.isDestroyed?.()) {
      runtime.tray = new Tray(resolveTrayIcon());
      runtime.tray.on('click', (_event, trayBounds) =>
        toggleMainWindowFromTrayEntity({ fromTrayClick: true, trayBounds })
      );
    }

    const contextMenu = buildTrayContextMenu();
    runtime.tray.setToolTip(APP_DISPLAY_NAME);
    runtime.tray.setContextMenu(contextMenu);
    // Rebuilds this menu with the monitor submenu once the helper answers (and
    // again after hotplug, next time the tray is rebuilt). Self-terminating: the
    // rebuild only happens when the monitor list actually changed.
    refreshLayerShellMonitors();
    if (IS_SMOKE_TEST_MODE) {
      runtime.smokeTestTrayReady = true;
      maybeFinishSmokeTest();
    }
  }

  function publishQuickAccess(rawItems) {
    const sanitized = sanitizeTrayQuickAccessItems(rawItems);
    const nextSignature = JSON.stringify(sanitized);
    if (nextSignature === trayQuickAccessSignature) {
      return { success: true, count: trayQuickAccessItems.length };
    }
    trayQuickAccessItems = sanitized;
    trayQuickAccessSignature = nextSignature;
    refreshTrayMenu();
    return { success: true, count: trayQuickAccessItems.length };
  }

  return {
    publishQuickAccess,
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
  };
}

module.exports = { createTrayController };
