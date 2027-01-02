const { chooseLayerMonitor } = require('../layer-placement.cjs');
const {
  buildLayerShellSpawnPlan,
  materializeLayerShellHelper,
  readInitialLayerShellOutputName,
  readInitialDockEdge,
  readInitialLayerShellWindowSize,
  resolveLayerShellHelperPath,
  waitForLayerShellHelperReady,
} = require('../layer-shell.cjs');

function createLayerLauncher(runtime) {
  const {
    app,
    path,
    fs,
    log,
    isHyprland,
    readHyprlandMonitors,
    userDataPath,
    serverRegistry,
    layerShellPositionFilePath,
    appDir,
  } = runtime;

  function spawnLayerShellHelper() {
    const resolvedHelperPath = resolveLayerShellHelperPath({
      isPackaged: app.isPackaged,
      appDir,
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
      dockEdge: readInitialDockEdge(nextDirectory),
      monitorWidth: startupMonitor?.width,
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

  return { spawnLayerShellHelper };
}

function createLayerPlacement(runtime) {
  const {
    log,
    isHyprland,
    readHyprlandMonitors,
    clampLayerPosition,
    isLayerShellChildProcess,
    electronScreen,
    layerShellRaiser,
    savedPinBounds,
    restartApplication,
  } = runtime;
  let layerRecoveryPending = false;
  const layerPositions = new Map();
  let dockOutputWidths;

  function recoverLayerOutput() {
    if (runtime.isQuitting || layerRecoveryPending) return;
    layerRecoveryPending = true;
    void restartApplication().catch((error) => {
      layerRecoveryPending = false;
      log.warn('Monitor recovery failed:', error.message);
    });
  }

  function refreshLayerPlacement() {
    if (!isLayerShellChildProcess || !runtime.mainWindow) return;
    const docked = runtime.mainWindow.__layerDocked;
    if (!isHyprland()) {
      if (!docked) return;
      // The compositor picks the output. Track logical widths independently
      // of workArea, which changes when our own exclusive zone takes effect.
      const widths = electronScreen
        .getAllDisplays()
        .filter(({ bounds }) => bounds.width > 0)
        .map(({ id, bounds }) => id + ':' + bounds.width)
        .sort()
        .join(',');
      if (!widths) return;
      const changed = dockOutputWidths !== undefined && widths !== dockOutputWidths;
      dockOutputWidths = widths;
      if (changed) recoverLayerOutput();
      return;
    }
    runtime.layerMonitors = readHyprlandMonitors();
    const preferredOutput =
      process.env.HA_WIDGET_LAYER_SHELL_OUTPUT || runtime.config.layerShellOutputName;
    const placementOutput = runtime.layerMonitors.some(
      (monitor) => monitor.name === preferredOutput
    )
      ? preferredOutput
      : runtime.layerActualMonitor?.name || process.env.HA_WIDGET_LAYER_ACTUAL_OUTPUT;
    const next = chooseLayerMonitor(runtime.layerMonitors, placementOutput);
    if (!next) {
      runtime.layerOutputWasRemoved = true;
      return;
    }
    // An output change needs fresh layer roles. The helper resolves the original
    // preferred output again, falling back if it is no longer available.
    const changedOutput =
      runtime.layerOutputWasRemoved ||
      (runtime.layerActualMonitor &&
        (runtime.layerActualMonitor.name !== next.name ||
          (docked && runtime.layerActualMonitor.width !== next.width)));
    runtime.layerOutputWasRemoved = false;
    runtime.layerActualMonitor = next;
    if (changedOutput) return recoverLayerOutput();
    placeLayerWindow(runtime.mainWindow);
    runtime.desktopPinWindows.forEach((pinWindow) => placeLayerWindow(pinWindow));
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
    return isHyprland() ? runtime.layerActualMonitor : getElectronLayerMonitor();
  }

  // `windowSize` is the size the surface is being given, which getBounds may not report yet.
  // `fixedOrigin` is where to put a surface that has no saved position when it has to stay where it
  // was drawn, instead of being placed from the pin's saved x and y and the search for a free spot.
  function placeLayerWindow(targetWindow, windowSize = null, fixedOrigin = null) {
    if (!layerShellRaiser || !targetWindow || targetWindow.isDestroyed()) return;
    const id = targetWindow.__desktopPinEntityId || 'main';
    // Hyprland reports its monitors and cursor, which placing the main widget and dragging need. On
    // the other compositors only the pins are placed, so they stop piling up in one corner.
    if (id === 'main' && (!isHyprland() || targetWindow.__layerDocked)) return;
    const monitor = getLayerPlacementMonitor();
    const saved = runtime.config.layerPositions?.[id]?.[monitor?.name];
    const pin = savedPinBounds(id);
    const initial =
      saved ||
      fixedOrigin ||
      (pin ? { x: pin.x - (monitor?.x || 0), y: pin.y - (monitor?.y || 0) } : null);
    const size = windowSize || targetWindow.getBounds();
    let position = clampLayerPosition(initial, size, monitor);
    if (pin && !saved && !fixedOrigin && monitor) {
      const occupied = [...runtime.desktopPinWindows.entries()]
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

  let layerShellMonitorRefreshInFlight = false;
  function refreshLayerShellMonitors() {
    if (!layerShellRaiser || layerShellMonitorRefreshInFlight) return;
    layerShellMonitorRefreshInFlight = true;
    layerShellRaiser
      .listOutputs()
      .then((outputs) => {
        layerShellMonitorRefreshInFlight = false;
        if (JSON.stringify(outputs) === JSON.stringify(runtime.layerShellMonitors)) return;
        runtime.layerShellMonitors = outputs;
        if (runtime.tray && !runtime.tray.isDestroyed?.()) runtime.createTray();
      })
      .catch((error) => {
        layerShellMonitorRefreshInFlight = false;
        log.debug?.('Layer-shell monitor refresh failed:', error?.message || error);
      });
  }

  return {
    layerPositions,
    refreshLayerPlacement,
    getLayerPlacementMonitor,
    placeLayerWindow,
    refreshLayerShellMonitors,
  };
}

module.exports = { createLayerLauncher, createLayerPlacement };
