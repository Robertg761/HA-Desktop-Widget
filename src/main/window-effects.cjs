function createWindowTransparency(runtime) {
  const {
    log,
    isLayerShellChildProcess,
    shouldUseTransparentWindow,
    usesCompositorOwnedPlacement,
    desktopPinWindows,
    OPAQUE_WINDOW_BACKGROUND_COLOR,
  } = runtime;

  function resolveFrostedGlassConfig(currentConfig = runtime.config, overrideFrostedGlass) {
    return typeof overrideFrostedGlass === 'boolean'
      ? overrideFrostedGlass
      : !!currentConfig?.frostedGlass;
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

  function getWindowTransparencyOptions(currentConfig = runtime.config) {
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

  function shouldUseNativeWindowOpacity(currentConfig = runtime.config) {
    const transparencyOptions = getWindowTransparencyOptions(currentConfig);
    return !currentConfig?.ui?.opaquePanels && !transparencyOptions.transparent;
  }

  function applyWindowOpacity(targetWindow, opacity, currentConfig = runtime.config) {
    if (!targetWindow || targetWindow.isDestroyed())
      return Math.max(0.5, Math.min(1, opacity || 1));
    const safeOpacity = Math.max(0.5, Math.min(1, opacity || 1));
    targetWindow.setOpacity(shouldUseNativeWindowOpacity(currentConfig) ? safeOpacity : 1);
    return safeOpacity;
  }

  // Use the same effective opacity for the widget and pins, including slider previews.
  // The return value stays the user's preference so an opaque preset never overwrites it.
  function applyWindowOpacityToAll(opacity, currentConfig = runtime.config) {
    const safeOpacity = Math.max(0.5, Math.min(1, opacity || 1));
    for (const target of [runtime.mainWindow, ...desktopPinWindows.values()]) {
      try {
        applyWindowOpacity(target, safeOpacity, currentConfig);
      } catch (error) {
        log.warn('Failed to apply window opacity:', error.message);
      }
    }
    return safeOpacity;
  }

  return {
    resolveFrostedGlassConfig,
    windowsAreAlwaysTransparent,
    getWindowTransparencyOptions,
    applyWindowOpacity,
    applyWindowOpacityToAll,
  };
}

function createWindowEffects(runtime) {
  const {
    log,
    isHyprland,
    hyprlandBlur,
    NATIVE_GLASS_SUPPORTED,
    resolveFrostedGlassConfig,
    getWindowTransparencyOptions,
  } = runtime;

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
        typeof currentConfigProvider === 'function'
          ? currentConfigProvider()
          : currentConfigProvider;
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

  // Chromium cannot blur the desktop behind a Linux window, so on Hyprland the compositor does it
  // for the widget's own surface (src/hyprland-blur.cjs).
  function applyHyprlandWidgetBlur(override) {
    if (process.platform !== 'linux' || !isHyprland()) return;
    const enabled = resolveFrostedGlassConfig(runtime.config, override);
    hyprlandBlur.applyWidgetBlur(enabled).then((accepted) => {
      if (accepted) return;
      log.debug('Hyprland did not accept the widget blur rule');
    });
  }

  return {
    wireWindowEffectsRefresh,
    applyDesktopPinWindowEffects,
    applyWindowEffectsToWindow,
    applyHyprlandWidgetBlur,
  };
}

module.exports = { createWindowTransparency, createWindowEffects };
