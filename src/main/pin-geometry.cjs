const { boundsVisibleOnAnyWorkArea } = require('../window-placement.cjs');
const { normalizeStrips } = require('../desktop-strips.cjs');
const {
  normalizeDesktopPinContentMinBounds,
  normalizeDesktopPinScale,
  clampDesktopPinBounds: clampDesktopPinBoundsWithWorkArea,
  getDesktopPinWindowBounds: getDesktopPinWindowBoundsInWorkArea,
} = require('../desktop-pin-bounds.js');

function createPinGeometry(runtime) {
  const {
    log,
    isLayerShellChildProcess,
    normalizeEntityId,
    getDesktopPinBaseBounds,
    getDesktopPinDomain,
    isStripId,
    electronScreen,
    DESKTOP_PIN_WINDOW_CORNER_RADIUS,
    usesCompositorOwnedPlacement,
    configStore,
    placeLayerWindow,
    desktopPinWindows,
    pinWindowIds,
    savedPinBounds,
    desktopPinContentMinBounds,
    mainT,
    isPlainObject,
    sendDesktopPinUpdate,
    runPostSaveSideEffect,
  } = runtime;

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
    const scale = runtime.config?.ui?.scale;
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

    if (!runtime.config?.desktopPins?.[normalizedEntityId]) {
      return { success: false, error: 'Desktop pin does not exist' };
    }

    const normalizedMinBounds = normalizeDesktopPinContentMinBounds(minBounds);
    if (!normalizedMinBounds) {
      return { success: false, error: 'Invalid content minimum bounds' };
    }

    const previousMinBounds = desktopPinContentMinBounds.get(normalizedEntityId);
    desktopPinContentMinBounds.set(normalizedEntityId, normalizedMinBounds);

    const currentBounds = runtime.config.desktopPins[normalizedEntityId];
    const clampedBounds = clampDesktopPinBounds(
      currentBounds,
      normalizedEntityId,
      0,
      currentBounds
    );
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
        pinBounds: runtime.config.desktopPins[normalizedEntityId],
        resized: true,
        ...(runtimeWarnings.length ? { runtimeWarnings } : {}),
      };
    }

    return {
      success: true,
      minBounds: normalizedMinBounds,
      pinBounds: runtime.config.desktopPins[normalizedEntityId],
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
      Math.round(
        DESKTOP_PIN_WINDOW_CORNER_RADIUS * normalizeDesktopPinScale(runtime.config?.ui?.scale)
      )
    );

    try {
      targetWindow.setShape(shape);
    } catch (error) {
      log.warn('Failed to apply rounded shape to desktop pin window:', error.message);
    }
  }

  return {
    clampDesktopPinBounds,
    getDesktopPinWorkArea,
    getDesktopPinWindowBounds,
    getDesktopPinBoundsFromWindow,
    applyDesktopPinBoundsToWindow,
    desktopPinWindowIsPlaced,
    applyDesktopPinBoundsToWindowIfMoved,
    syncDesktopPinContentMinBounds,
    normalizeDesktopPinsConfig,
    getDesktopPinBounds,
    applyDesktopPinDesktopBehavior,
    applyDesktopPinWindowShape,
  };
}

module.exports = { createPinGeometry };
