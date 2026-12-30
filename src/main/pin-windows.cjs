/** Manage desktop pin windows, placement, drag, resize and edit sessions. */
const { BrowserWindow } = require('electron');
const log = require('electron-log');
const { clampLayerPosition } = require('../layer-placement.cjs');
const {
  normalizeEntityId,
  getDesktopPinDomain,
  resizeDesktopPinBounds: resizeDesktopPinBoundsInWorkArea,
} = require('../desktop-pin-bounds.js');
const { isStripId } = require('../desktop-strips.cjs');
const { snapDesktopPinPosition } = require('../desktop-pin-snap.cjs');
const { DESKTOP_PIN_NUDGE_LIMIT } = require('../desktop-pin-resize.cjs');
const { getAppIconPath } = require('../platform.cjs');
const { onWindowBoundsChanged } = require('../window-bounds-events.cjs');
const settingsFields = require('../../packages/widget-renderer/src/settings-fields.cjs');

function createPinWindowsController(runtime) {
  const {
    PRELOAD_SCRIPT_PATH,
    isLayerShellChildProcess,
    hardenRendererNavigation,
    getDesktopPinWindowTitle,
    usesCompositorOwnedPlacement,
    configStore,
    runBackgroundConfigMutation,
    layerShellRaiser,
    layerPositions,
    getLayerPlacementMonitor,
    placeLayerWindow,
    desktopPinWindows,
    pinWindowIds,
    savedPinBounds,
    setSavedPinBounds,
    desktopPinContentMinBounds,
    latestEntityStates,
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
    appRoot,
  } = runtime;

  // A pin being resized from a corner handle: the work area the drag began on, and the timer that
  // writes the final size if the renderer never reports the drag as finished.
  const desktopPinResizeSessions = new Map();
  const DESKTOP_PIN_RESIZE_IDLE_SAVE_MS = 1500;
  const DESKTOP_PIN_RESIZE_CORNERS = new Set([
    'top-left',
    'top-right',
    'bottom-left',
    'bottom-right',
  ]);

  function focusDesktopPinWindow(entityId) {
    const window = desktopPinWindows.get(entityId);
    if (!window || window.isDestroyed()) {
      return { focused: false, exists: false };
    }

    if (window.isMinimized()) {
      window.restore();
    }
    window.show();
    window.focus();
    window.moveTop();
    return { focused: window.isFocused(), exists: true };
  }

  function closeDesktopPinWindow(entityId, options = {}) {
    const window = desktopPinWindows.get(entityId);
    if (!window || window.isDestroyed()) return;
    window.__desktopPinProgrammaticClose = true;
    if (options.destroyConfig && runtime.config?.desktopPins?.[entityId]) {
      delete runtime.config.desktopPins[entityId];
    }
    window.close();
  }

  function applyDesktopPinEditModeToWindow(targetWindow) {
    if (!targetWindow || targetWindow.isDestroyed()) return;

    if (typeof targetWindow.setMovable === 'function') {
      try {
        targetWindow.setMovable(!!runtime.desktopPinEditMode);
      } catch (error) {
        log.warn('Failed to update desktop pin movable state:', error.message);
      }
    }
  }

  function setDesktopPinEditMode(enabled) {
    // Reorganizing moves the pins, so hidden pins come back for it.
    if (enabled) trayQuickActions.setPinsHidden(false, 'reorganizing pins');
    runtime.desktopPinEditMode = !!enabled;
    if (!runtime.desktopPinEditMode && desktopPinResizeSessions.size > 0) {
      // A drag the renderer never finished: keep the size it reached.
      desktopPinResizeSessions.forEach((_session, entityId) => settleDesktopPinResize(entityId));
    }
    desktopPinWindows.forEach((window, entityId) => {
      applyDesktopPinEditModeToWindow(window);
      sendDesktopPinUpdate(entityId, { type: 'edit-mode' });
    });

    return { success: true, enabled: runtime.desktopPinEditMode };
  }

  /**
   * Ends pin edit mode from the main process, because the window that holds its exit controls (the
   * Reorganize button, Escape) is going away. Pin edit mode follows the main renderer's Reorganize
   * mode, so the renderer is told too: left alone it would come back on show still reorganizing, with
   * pins that are no longer editable, and the first press of the button would seem to do nothing.
   */
  function endDesktopPinEditModeFromMainProcess() {
    if (!runtime.desktopPinEditMode) return;
    setDesktopPinEditMode(false);
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      runtime.mainWindow.webContents.send('desktop-pin-edit-mode-ended');
    }
  }

  // A corner drag reports itself in the bounds it sends: { width, height, resize: { corner, final } }.
  function normalizeDesktopPinResizeRequest(resize) {
    if (!isPlainObject(resize) || !DESKTOP_PIN_RESIZE_CORNERS.has(resize.corner)) return null;
    return { corner: resize.corner, final: resize.final === true };
  }

  function endDesktopPinResizeSession(entityId) {
    const session = desktopPinResizeSessions.get(entityId);
    if (!session) return;
    clearTimeout(session.idleTimer);
    desktopPinResizeSessions.delete(entityId);
  }

  // Where a layer surface sits. It is placed from layerPositions, in its monitor's own coordinates,
  // not from the x and y the pin saved. Null wherever the app does not place the surface itself.
  function getDesktopPinLayerPlacement(entityId) {
    if (!isLayerShellChildProcess) return null;
    const monitor = getLayerPlacementMonitor();
    const origin = layerPositions.get(entityId);
    if (!monitor?.name || !origin) return null;
    const { workArea } = monitor;
    return {
      monitor,
      origin,
      workArea: {
        x: monitor.x + workArea.x,
        y: monitor.y + workArea.y,
        width: workArea.width,
        height: workArea.height,
      },
    };
  }

  // Sets or, with a null position, removes the saved spot of a layer surface on one monitor. The
  // config is replaced rather than edited so an earlier reference to it stays what it was.
  function setDesktopPinLayerPosition(entityId, monitorName, position) {
    const next = { ...runtime.config.layerPositions };
    const outputs = { ...next[entityId] };
    if (position) outputs[monitorName] = position;
    else delete outputs[monitorName];
    if (Object.keys(outputs).length > 0) next[entityId] = outputs;
    else delete next[entityId];
    runtime.config.layerPositions = next;
  }

  // The work area a drag began on. Re-picking the display for every step would hand a pin that
  // straddles two monitors to whichever holds more of it, and it would jump between them.
  //
  // The session also keeps what config.json held when the drag began. Every step of a drag changes
  // the config and the window in memory and the file is written once at the end, so a final save
  // that fails has to go back to this, not to the step before it. That is the file as it was when
  // the drag began: an unrelated save that runs mid-drag (a Settings change, another pin's move)
  // writes the size in memory out with the rest of the config, and a failed final save then puts
  // the pin back to a size the file no longer holds. The in-memory design cannot avoid that.
  //
  // `drawn` is where the surface was drawn, which a pin that has no saved layer position goes back
  // to, since placing it afresh could pick another spot.
  function getDesktopPinResizeSession(entityId, startBounds, layerPlacement = null) {
    let session = desktopPinResizeSessions.get(entityId);
    if (!session) {
      const monitorName = layerPlacement?.monitor.name;
      session = {
        workArea:
          layerPlacement?.workArea ||
          getDesktopPinWorkArea(getDesktopPinWindowBounds(entityId, startBounds)),
        persisted: {
          bounds: startBounds,
          layer: layerPlacement
            ? {
                monitorName,
                position: runtime.config.layerPositions?.[entityId]?.[monitorName] || null,
                drawn: { ...layerPlacement.origin },
              }
            : null,
        },
        idleTimer: null,
        revision: 0,
      };
      desktopPinResizeSessions.set(entityId, session);
    }
    clearTimeout(session.idleTimer);
    session.revision += 1;
    session.idleTimer = setTimeout(
      () => settleDesktopPinResize(entityId),
      DESKTOP_PIN_RESIZE_IDLE_SAVE_MS
    );
    return session;
  }

  // Ends a drag the renderer went quiet on (or never finished) by writing the size it reached. The
  // write is durable and the session is kept until it has finished: if it fails the pin goes back to
  // what config.json holds, so a drag that resumes does not take an unsaved size for its starting
  // point, and a later failed save does not "restore" one. Runs in the config queue, behind any
  // step already waiting there; a step that got in first has carried the drag on, and the new idle
  // timer owns the session.
  function settleDesktopPinResize(entityId) {
    const session = desktopPinResizeSessions.get(entityId);
    if (!session) return;
    clearTimeout(session.idleTimer);
    const { revision } = session;
    runBackgroundConfigMutation(async () => {
      if (desktopPinResizeSessions.get(entityId) !== session || session.revision !== revision)
        return;
      // The drag already put the size in the config; this writes it.
      const persistence = await configStore.apply(null, { origin: 'desktop-pin-bounds' });
      endDesktopPinResizeSession(entityId);
      if (!persistence.success) {
        log.warn('Failed to save the desktop pin size:', persistence.error);
        restoreDesktopPinPersistedBounds(entityId, session.persisted, session.workArea);
      }
    }, 'desktop pin resize save');
  }

  // Puts a pin back to what config.json holds after a drag whose save failed: the saved bounds and
  // layer position, in the config and on screen. A surface with no saved position goes back to where
  // it was drawn. A pin unpinned while its save was running stays gone: unpinning does not end a
  // resize session, and restoring would put the removed pin back for the next save to write out.
  function restoreDesktopPinPersistedBounds(entityId, persisted, workArea) {
    if (!savedPinBounds(entityId)) return;
    setSavedPinBounds(entityId, persisted.bounds);
    if (persisted.layer) {
      setDesktopPinLayerPosition(entityId, persisted.layer.monitorName, persisted.layer.position);
    }
    const window = desktopPinWindows.get(entityId);
    if (window && !window.isDestroyed()) {
      applyDesktopPinBoundsToWindow(window, persisted.bounds, workArea, persisted.layer?.drawn);
    }
    sendDesktopPinUpdate(entityId, { type: 'bounds' });
  }

  async function updateDesktopPinBounds(entityId, nextBounds = {}) {
    const normalizedEntityId = normalizeEntityId(entityId);
    if (!normalizedEntityId) {
      return { success: false, error: 'Invalid entity ID' };
    }

    const { resize, ...requestedBounds } = isPlainObject(nextBounds) ? nextBounds : {};
    const resizeRequest = normalizeDesktopPinResizeRequest(resize);
    if (
      !runtime.desktopPinEditMode &&
      !(normalizedEntityId.startsWith('camera.') && resizeRequest)
    ) {
      return { success: false, error: 'Desktop pin edit mode is not active' };
    }

    if (!savedPinBounds(normalizedEntityId)) {
      return { success: false, error: 'Desktop pin does not exist' };
    }

    const previousBounds = savedPinBounds(normalizedEntityId);
    if (
      isStripId(normalizedEntityId) &&
      (resize || 'width' in requestedBounds || 'height' in requestedBounds)
    ) {
      return { success: false, error: 'Strip size follows its layout' };
    }
    const layerPlacement = resizeRequest ? getDesktopPinLayerPlacement(normalizedEntityId) : null;
    const resizeSession = resizeRequest
      ? getDesktopPinResizeSession(normalizedEntityId, previousBounds, layerPlacement)
      : null;
    // What a failed save goes back to; a drag still open when a plain update arrives keeps its own.
    const persisted = (resizeSession || desktopPinResizeSessions.get(normalizedEntityId))
      ?.persisted || { bounds: previousBounds, layer: null };

    const clampedBounds = resizeRequest
      ? resizeDesktopPinBoundsInWorkArea(
          layerPlacement
            ? {
                ...previousBounds,
                x: layerPlacement.monitor.x + layerPlacement.origin.x,
                y: layerPlacement.monitor.y + layerPlacement.origin.y,
              }
            : previousBounds,
          {
            ...requestedBounds,
            corner: resizeRequest.corner,
            dragStart: resizeSession.persisted.bounds,
          },
          {
            entityId: normalizedEntityId,
            contentMinBounds: desktopPinContentMinBounds.get(normalizedEntityId) || null,
            workArea: resizeSession.workArea,
            scale: runtime.config?.ui?.scale,
          }
        )
      : clampDesktopPinBounds(
          {
            ...previousBounds,
            ...requestedBounds,
          },
          normalizedEntityId,
          0,
          previousBounds,
          { clampPosition: true }
        );
    // A handle on the top or left edge moves the window's origin so the opposite edge stays put.
    // Where the app places windows that is the saved x and y. A layer surface is placed from its
    // layer position, so that carries the move; on any other native Wayland session the compositor
    // keeps the origin, the window grows from it, and the saved x and y stay as they were.
    //
    // The layer position is written on every step, even for a handle that leaves the origin where
    // it was. A pin the app placed itself (to clear its neighbours) has no saved position, and
    // without one its surface would be placed afresh from the pin's saved x and y as soon as its
    // size changed, which can be another spot. Resizing a pin pins it where it is drawn.
    if (layerPlacement) {
      setDesktopPinLayerPosition(normalizedEntityId, layerPlacement.monitor.name, {
        x: clampedBounds.x - layerPlacement.monitor.x,
        y: clampedBounds.y - layerPlacement.monitor.y,
      });
    }
    if (usesCompositorOwnedPlacement) {
      clampedBounds.x = previousBounds.x;
      clampedBounds.y = previousBounds.y;
    }

    setSavedPinBounds(normalizedEntityId, clampedBounds);

    // A drag reports a new size every frame. Apply it to the window now and write the file when the
    // drag ends, instead of rewriting config.json and redrawing every window a hundred times.
    if (resizeRequest && !resizeRequest.final) {
      const window = desktopPinWindows.get(normalizedEntityId);
      if (window && !window.isDestroyed()) {
        applyDesktopPinBoundsToWindow(window, clampedBounds, resizeSession.workArea);
      }
      sendDesktopPinUpdate(normalizedEntityId, { type: 'bounds' });
      return { success: true, pinBounds: clampedBounds };
    }

    const workArea = resizeSession?.workArea || null;
    endDesktopPinResizeSession(normalizedEntityId);
    const persistence = await configStore.apply(null, { origin: 'desktop-pin-bounds' });
    if (!persistence.success) {
      restoreDesktopPinPersistedBounds(normalizedEntityId, persisted, workArea);
      return {
        success: false,
        error: mainT('Failed to save desktop pin position: {{error}}', {
          error: persistence.error,
        }),
        pinBounds: persisted.bounds,
      };
    }

    const { runtimeWarnings } = persistence;
    await runPostSaveSideEffect(runtimeWarnings, 'desktop pin bounds', () => {
      const window = desktopPinWindows.get(normalizedEntityId);
      if (window && !window.isDestroyed()) {
        applyDesktopPinBoundsToWindow(window, clampedBounds, workArea);
      }
    });
    await runPostSaveSideEffect(runtimeWarnings, 'desktop pin bounds update', () =>
      sendDesktopPinUpdate(normalizedEntityId, { type: 'bounds' })
    );
    return {
      success: true,
      pinBounds: clampedBounds,
      ...(runtimeWarnings.length ? { runtimeWarnings } : {}),
    };
  }

  function normalizeDesktopPinNudge(delta) {
    const read = (value) =>
      Number.isInteger(value) && Math.abs(value) <= DESKTOP_PIN_NUDGE_LIMIT ? value : null;
    const dx = read(delta?.dx ?? 0);
    const dy = read(delta?.dy ?? 0);
    return dx === null || dy === null ? null : { dx, dy };
  }

  /**
   * Move a pin by a few pixels from the arrow keys in Reorganize mode. A nudge is the fine control
   * for spacing snapping would undo, so it never snaps: it only stays on the work area.
   */
  async function nudgeDesktopPin(entityId, delta) {
    const normalizedEntityId = normalizeEntityId(entityId);
    const step = normalizeDesktopPinNudge(delta);
    if (!normalizedEntityId || !step) return { success: false, error: 'Invalid nudge' };
    if (!runtime.desktopPinEditMode) {
      return { success: false, error: 'Desktop pin edit mode is not active' };
    }
    const pin = savedPinBounds(normalizedEntityId);
    if (!pin) return { success: false, error: 'Desktop pin does not exist' };
    if (step.dx === 0 && step.dy === 0) return { success: true, pinBounds: pin };

    // A layer surface sits at its layer position, in its monitor's coordinates, like a drag leaves it.
    // It is on native Wayland, but placed by the app, so it is moved before the check below. Every
    // placed surface has a position in layerPositions, also a pin the app placed itself that has no
    // saved one in config.layerPositions yet.
    const layerPlacement = getDesktopPinLayerPlacement(normalizedEntityId);
    const pinWindow = desktopPinWindows.get(normalizedEntityId);
    if (layerPlacement && pinWindow && !pinWindow.isDestroyed()) {
      if (runtime.layerDrag?.id === normalizedEntityId)
        return { success: false, error: 'Pin is dragged' };
      const { monitor, origin } = layerPlacement;
      const position = clampLayerPosition(
        { x: origin.x + step.dx, y: origin.y + step.dy },
        pinWindow.getBounds(),
        monitor
      );
      // Held against the work area's edge: nothing moves, so there is nothing to save.
      if (position.x === origin.x && position.y === origin.y)
        return { success: true, pinBounds: pin };
      const savedPosition =
        runtime.config.layerPositions?.[normalizedEntityId]?.[monitor.name] || null;
      layerPositions.set(normalizedEntityId, position);
      layerShellRaiser?.place(pinWindow.getTitle(), position);
      setDesktopPinLayerPosition(normalizedEntityId, monitor.name, position);
      const persistence = await configStore.apply(null, { origin: 'local' });
      if (!persistence.success) {
        setDesktopPinLayerPosition(normalizedEntityId, monitor.name, savedPosition);
        // Unless a drag of the pin began during the save: the pin is the drag's now.
        if (runtime.layerDrag?.id !== normalizedEntityId) {
          layerPositions.set(normalizedEntityId, origin);
          layerShellRaiser?.place(pinWindow.getTitle(), origin);
        }
        return {
          success: false,
          error: mainT('Failed to save desktop pin position: {{error}}', {
            error: persistence.error,
          }),
        };
      }
      return { success: true, pinBounds: pin };
    }
    if (usesCompositorOwnedPlacement) return { success: false, error: 'unsupported' };

    // The keys move the pin from where it is drawn, as a drag does. That is its saved spot, unless the
    // saved spot is off every screen (its monitor is unplugged) and it is drawn on one that is left.
    //
    // A drop still waiting out its save would land after this and put the pin back where it was
    // dropped. It is settled here instead, snapped as its own save would have snapped it (only the
    // arrow keys never snap), and the keys move the pin on from there. It is kept in the config as the
    // drop's save would have kept it, so a nudge that cannot be saved leaves the pin where it was
    // dropped, not back where it was before the drag.
    const drawn = pinWindow && !pinWindow.isDestroyed();
    let start = drawn ? getDesktopPinBoundsFromWindow(normalizedEntityId, pinWindow) : pin;
    let dropSettled = false;
    if (drawn && pinWindow.__desktopPinSaveTimer) {
      clearTimeout(pinWindow.__desktopPinSaveTimer);
      pinWindow.__desktopPinSaveTimer = null;
      const droppedBounds =
        pinWindow.__desktopPinPendingBounds ||
        getDesktopPinBoundsFromWindow(normalizedEntityId, pinWindow);
      pinWindow.__desktopPinPendingBounds = null;
      start = snapDesktopPinBounds(normalizedEntityId, pinWindow, droppedBounds);
      setSavedPinBounds(normalizedEntityId, start);
      dropSettled = true;
    }
    const next = clampDesktopPinBounds(
      { ...start, x: start.x + step.dx, y: start.y + step.dy },
      normalizedEntityId,
      0,
      start,
      { clampPosition: true }
    );
    // Held against the work area's edge, with no drop to save either: nothing to do. Judged by where
    // the pin would be drawn, since above 100% text size a pin drawn against the edge can be saved
    // further along, and steps it would not show are not worth saving.
    const unmoved = drawn
      ? desktopPinWindowIsPlaced(pinWindow, normalizedEntityId, next)
      : next.x === pin.x && next.y === pin.y;
    if (!dropSettled && unmoved) return { success: true, pinBounds: pin };
    return updateDesktopPinBounds(normalizedEntityId, { x: next.x, y: next.y });
  }

  function createDesktopPinWindow(entityId, options = {}) {
    const normalizedEntityId = normalizeEntityId(entityId);
    if (!normalizedEntityId) return null;

    const existingWindow = desktopPinWindows.get(normalizedEntityId);
    if (existingWindow && !existingWindow.isDestroyed()) {
      if (options.focus) {
        focusDesktopPinWindow(normalizedEntityId);
      }
      sendDesktopPinUpdate(normalizedEntityId, { type: 'bootstrap' });
      return existingWindow;
    }

    const pinBounds = getDesktopPinBounds(normalizedEntityId, savedPinBounds(normalizedEntityId));

    setSavedPinBounds(normalizedEntityId, pinBounds);
    const windowBounds = getDesktopPinWindowBounds(normalizedEntityId, pinBounds);

    const iconPath = getAppIconPath(appRoot);
    const transparencyOptions = getWindowTransparencyOptions(runtime.config);
    const pinPositionOptions = usesCompositorOwnedPlacement
      ? {}
      : { x: windowBounds.x, y: windowBounds.y };
    const isCameraPin = getDesktopPinDomain(normalizedEntityId) === 'camera';
    const windowOptions = {
      ...pinPositionOptions,
      width: windowBounds.width,
      height: windowBounds.height,
      transparent: transparencyOptions.transparent,
      backgroundColor: transparencyOptions.backgroundColor,
      frame: false,
      // A stable per-entity title, so a compositor window rule can target a single pin
      // (see docs/linux-wayland-notes.md for the KWin rule that keeps a position on Wayland).
      title: getDesktopPinWindowTitle(normalizedEntityId),
      hasShadow: false,
      alwaysOnTop: isCameraPin || isStripId(normalizedEntityId),
      skipTaskbar: true,
      // Frameless pins resize through the four custom handles, including outside edit mode for PiP.
      resizable: false,
      maximizable: false,
      minimizable: isCameraPin,
      fullscreenable: false,
      movable: runtime.desktopPinEditMode,
      icon: iconPath,
      show: false,
      webPreferences: {
        preload: PRELOAD_SCRIPT_PATH,
        nodeIntegration: false,
        contextIsolation: true,
        webSecurity: true,
        // Off on purpose, as in every window: see src/spell-checker.cjs.
        spellcheck: false,
      },
    };

    if (process.platform === 'linux') {
      windowOptions.roundedCorners = false;
    }

    // Desktop pin windows render their own rounded glass surface in CSS, so they never get native
    // acrylic or vibrancy: it would leave a rectangular backdrop behind the rounded widget.
    // applyDesktopPinWindowEffects turns both off for the same reason.

    const pinWindow = new BrowserWindow(windowOptions);
    keepOutOfTaskbarWhenShown(pinWindow);
    pinWindow.__desktopPinTransparent = transparencyOptions.transparent;
    hardenRendererNavigation(pinWindow);
    pinWindow.setMenuBarVisibility(false);
    pinWindow.__desktopPinEntityId = normalizedEntityId;
    desktopPinWindows.set(normalizedEntityId, pinWindow);
    if (isLayerShellChildProcess) {
      placeLayerWindow(pinWindow);
      pinWindow.webContents.on('did-finish-load', () => placeLayerWindow(pinWindow));
    }

    // index.html would rename the window to its <title> as it loads, which would fold every
    // pin back into one name and leave window rules nothing per-pin to match.
    pinWindow.on('page-title-updated', (event) => {
      event.preventDefault();
    });

    try {
      applyWindowOpacity(pinWindow, runtime.config.opacity, runtime.config);
    } catch (error) {
      log.warn('Failed to set desktop pin opacity:', error.message);
    }
    applyDesktopPinWindowShape(pinWindow, windowBounds);
    applyDesktopPinWindowEffects(pinWindow, runtime.config);
    wireWindowEffectsRefresh(pinWindow, () => runtime.config, false);
    applyDesktopPinEditModeToWindow(pinWindow);

    const persistBounds = () => {
      if (
        usesCompositorOwnedPlacement ||
        isLayerShellChildProcess ||
        pinWindow.__desktopPinApplyingBounds
      ) {
        return;
      }
      if (!runtime.desktopPinEditMode) {
        // A window manager gesture (Meta+drag on KWin) can still move a pin that is not movable
        // here. Moves outside Reorganize are not saved, so put the pin back where it is saved once
        // the gesture settles, instead of leaving it somewhere the next config push will undo.
        scheduleDesktopPinSnapBack(pinWindow);
        return;
      }
      if (pinWindow.__desktopPinSaveTimer) {
        clearTimeout(pinWindow.__desktopPinSaveTimer);
      }
      // Linux also reports moves the app made (creation, a scale change, keeping the pin on
      // screen). A pin that sits where its saved bounds put it has not been moved.
      const { x, y, width, height } = pinWindow.getBounds();
      const placedBounds = getDesktopPinWindowBounds(
        normalizedEntityId,
        savedPinBounds(normalizedEntityId) || {}
      );
      if (
        x === placedBounds.x &&
        y === placedBounds.y &&
        width === placedBounds.width &&
        height === placedBounds.height
      ) {
        pinWindow.__desktopPinSaveTimer = null;
        pinWindow.__desktopPinPendingBounds = null;
        return;
      }
      pinWindow.__desktopPinPendingBounds = getDesktopPinBoundsFromWindow(
        normalizedEntityId,
        pinWindow
      );
      pinWindow.__desktopPinSaveTimer = setTimeout(() => {
        pinWindow.__desktopPinSaveTimer = null;
        if (!pinWindow || pinWindow.isDestroyed()) return;
        if (!runtime.desktopPinEditMode) return;
        const droppedBounds =
          pinWindow.__desktopPinPendingBounds ||
          getDesktopPinBoundsFromWindow(normalizedEntityId, pinWindow);
        pinWindow.__desktopPinPendingBounds = null;
        const nextBounds = snapDesktopPinBounds(normalizedEntityId, pinWindow, droppedBounds);
        runBackgroundConfigMutation(() => {
          setSavedPinBounds(normalizedEntityId, nextBounds);
          configStore.save({ origin: 'local' });
          // The saved bounds are held to one work area; a pin dropped across a monitor edge or past
          // the screen snaps to them now, not at the next unrelated config push.
          applyDesktopPinBoundsToWindow(pinWindow, nextBounds);
          pushConfigToRenderer();
          sendDesktopPinUpdate(normalizedEntityId, { type: 'bounds' });
        }, 'desktop pin bounds save');
      }, 180);
    };

    onWindowBoundsChanged(pinWindow, { platform: process.platform, onMove: persistBounds });

    pinWindow.on('close', (event) => {
      if (runtime.isQuitting || pinWindow.__desktopPinProgrammaticClose) return;
      if (event && typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
    });

    if (isCameraPin) {
      // A crashed renderer cannot run its beforeunload hook.
      const stopSignaling = () => {
        if (!runtime.isQuitting && desktopPinWindows.get(normalizedEntityId) === pinWindow) {
          void forwardDesktopPinActionToMainWindow(normalizedEntityId, 'camera-signal', {
            type: 'stop',
          });
        }
      };
      pinWindow.webContents.on('render-process-gone', stopSignaling);
      pinWindow.on('closed', stopSignaling);
    }
    runtime.rendererRecovery.watchDesktopPin(normalizedEntityId, pinWindow);

    pinWindow.on('closed', () => {
      desktopPinWindows.delete(normalizedEntityId);
      clearTimeout(pinWindow.__desktopPinSnapBackTimer);
      if (pinWindow.__desktopPinSaveTimer) {
        clearTimeout(pinWindow.__desktopPinSaveTimer);
        pinWindow.__desktopPinSaveTimer = null;
      }
    });

    pinWindow.loadFile('index.html', {
      query: { mode: 'desktop-pin', entityId: normalizedEntityId },
    });
    pinWindow.webContents.on('did-finish-load', () => {
      // A pin made just now is told so, once: a reload after a crash is not a new pin.
      const highlight = desktopPinsToHighlight.delete(normalizedEntityId);
      sendDesktopPinUpdate(normalizedEntityId, {
        type: 'bootstrap',
        ...(highlight && { highlight }),
      });
      applyDesktopPinDesktopBehavior(pinWindow);
      applyDesktopPinEditModeToWindow(pinWindow);
      if (options.focus) {
        pinWindow.show();
        pinWindow.focus();
        pinWindow.moveTop();
      } else if (typeof pinWindow.showInactive === 'function') {
        pinWindow.showInactive();
      } else {
        pinWindow.show();
      }
    });

    return pinWindow;
  }

  // Snapping is on until it is turned off in Settings > Appearance.
  function desktopPinSnapEnabled() {
    return settingsFields.settingValue(runtime.config, 'ui.desktopPinSnap');
  }

  /**
   * The saved bounds of a pin dropped in Reorganize mode, lined up with the other pins and the
   * screen edges when the drop was close to one, so a column of pins forms a straight line.
   */
  function snapDesktopPinBounds(entityId, pinWindow, droppedBounds) {
    if (!desktopPinSnapEnabled()) return droppedBounds;
    const { width, height } = pinWindow.getBounds();
    const rect = { x: droppedBounds.x, y: droppedBounds.y, width, height };
    const others = [...desktopPinWindows.entries()]
      .filter(
        ([otherId, other]) => otherId !== entityId && !other.isDestroyed() && other.isVisible()
      )
      .map(([, other]) => other.getBounds());
    const { x, y } = snapDesktopPinPosition(rect, {
      others,
      workArea: getDesktopPinWorkArea(rect),
    });
    if (x === droppedBounds.x && y === droppedBounds.y) return droppedBounds;
    return getDesktopPinBounds(entityId, { ...droppedBounds, x, y }, { clampPosition: true });
  }

  const DESKTOP_PIN_SNAP_BACK_DELAY_MS = 250;

  // A window manager that will not leave a pin on its saved spot (it adds a frame, or tiles it) would
  // otherwise be fought forever: every correction is itself a move.
  const DESKTOP_PIN_SNAP_BACK_LIMIT = 3;

  /**
   * Put a pin back on its saved bounds after something other than the app moved it. Debounced, so a
   * window manager's drag has ended before the pin jumps back.
   */
  function scheduleDesktopPinSnapBack(pinWindow) {
    clearTimeout(pinWindow.__desktopPinSnapBackTimer);
    pinWindow.__desktopPinSnapBackTimer = setTimeout(() => {
      pinWindow.__desktopPinSnapBackTimer = null;
      if (!pinWindow || pinWindow.isDestroyed() || runtime.desktopPinEditMode) return;
      const entityId = pinWindow.__desktopPinEntityId;
      const saved = savedPinBounds(entityId);
      if (!saved) return;
      if (desktopPinWindowIsPlaced(pinWindow, entityId, saved)) {
        pinWindow.__desktopPinSnapBacks = 0;
        return;
      }
      pinWindow.__desktopPinSnapBacks = (pinWindow.__desktopPinSnapBacks || 0) + 1;
      if (pinWindow.__desktopPinSnapBacks > DESKTOP_PIN_SNAP_BACK_LIMIT) return;
      applyDesktopPinBoundsToWindow(pinWindow, saved);
    }, DESKTOP_PIN_SNAP_BACK_DELAY_MS);
  }

  function syncDesktopPinWindowsWithConfig(options = {}) {
    const configuredPins = pinWindowIds();
    // Pins hidden from the tray keep their saved place but have no windows until shown again.
    const desiredPins = trayQuickActions.arePinsHidden() ? [] : configuredPins;

    // Pin windows are the only consumer of the published entity states, and the renderer
    // stops publishing while no pins are configured, so drop the cached map rather than
    // holding a full stale copy of the HA state. hasPublishedHaSnapshot resets with it,
    // keeping the bootstrap's hasSnapshot truthful for the next pin created later.
    if (configuredPins.length === 0) {
      latestEntityStates.clear();
      runtime.hasPublishedHaSnapshot = false;
      runtime.desktopPinSnapshotRequestedAt = Number.NEGATIVE_INFINITY;
    }

    desktopPinWindows.forEach((_window, entityId) => {
      if (!desiredPins.includes(entityId)) {
        closeDesktopPinWindow(entityId);
      }
    });

    desiredPins.forEach((entityId) => {
      const bounds = getDesktopPinBounds(entityId, savedPinBounds(entityId));
      setSavedPinBounds(entityId, bounds);
      const window = desktopPinWindows.get(entityId);
      if (!window || window.isDestroyed()) {
        createDesktopPinWindow(entityId, {
          focus: !!options.focusEntityId && options.focusEntityId === entityId,
        });
        return;
      }

      // A "Text and control size" change arrives here too: the saved bounds stay the same and the
      // window is resized to the new scale.
      applyDesktopPinBoundsToWindowIfMoved(window, entityId, bounds);

      try {
        applyWindowOpacity(window, runtime.config.opacity, runtime.config);
      } catch (error) {
        log.warn('Failed to refresh desktop pin window state:', error.message);
      }
      applyDesktopPinEditModeToWindow(window);
      applyDesktopPinWindowEffects(window, runtime.config);
      sendDesktopPinUpdate(entityId, { type: 'config' });
    });
  }

  return {
    closeDesktopPinWindow,
    setDesktopPinEditMode,
    endDesktopPinEditModeFromMainProcess,
    updateDesktopPinBounds,
    nudgeDesktopPin,
    desktopPinSnapEnabled,
    syncDesktopPinWindowsWithConfig,
  };
}

module.exports = { createPinWindowsController };
