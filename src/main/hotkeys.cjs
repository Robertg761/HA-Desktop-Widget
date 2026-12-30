/** Register hotkey IPC and manage the portal, globalShortcut and native hook backends. */
const { globalShortcut, systemPreferences } = require('electron');
const log = require('electron-log');
const {
  isHyprland,
  isPortalBindingRegistered,
  hyprlandBinding,
  LEGACY_PORTAL_APP_IDS,
  legacyPortalBindingNotice,
} = require('../linux-desktop.cjs');
const {
  PORTAL_SHORTCUTS_BACKEND,
  createPortalGlobalShortcutsController,
} = require('../portal-global-shortcuts.cjs');
const {
  acceleratorToUiohookParts,
  acceleratorsConflict,
  validateAccelerator,
} = require('../accelerators.cjs');
const {
  liveEntityHotkeys,
  resolveEntityHotkeyAction,
  supportsEntityHotkey,
} = require('../entity-hotkeys.cjs');
const { isAccessibilityGranted } = require('../macos-accessibility.cjs');

function createHotkeysController(runtime) {
  const {
    IS_ISOLATED_PROFILE,
    IS_SMOKE_TEST_MODE,
    usesLinuxPopupHotkeyBackend,
    usesPortalGlobalShortcuts,
    hasLegacyGlobalShortcutFallback,
    configStore,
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
  } = runtime;

  const registeredEntityHotkeyAccelerators = new Set();

  let popupHotkeyConfig = null; // Stores { keycode, alt, ctrl, shift, meta }

  let popupHotkeyKeydownHandler = null; // Reference to keydown handler for cleanup

  let popupHotkeyKeyupHandler = null; // Reference to keyup handler for cleanup

  let uIOhookRunning = false; // Track whether uIOhook is currently running

  let _popupHotkeyWindowVisible = false; // Toggle mode: track whether window is currently shown via hotkey

  let popupHotkeyLastShownTime = null;

  // True while a hotkey recorder in the renderer is listening (see setHotkeyRecording). Global
  // shortcuts grab their chord before Chromium sees it, so while it is set the entity and popup
  // shortcuts are released, and any that still fire are ignored.
  let hotkeyRecording = false;

  // Global Hotkey IPC Handlers
  ipcRoutes.handle('register-hotkey', async (_sender, entityId, hotkey, action) => {
    resumePausedHotkeysForEdit();
    const normalizedEntityId = normalizeIpcEntityIdForKey(entityId);
    if (!normalizedEntityId) {
      return { success: false, error: 'Invalid entity ID' };
    }
    // A hotkey on any other domain would be a shortcut that does nothing.
    if (!supportsEntityHotkey(normalizedEntityId)) {
      return { success: false, error: mainT('Hotkeys cannot control this kind of entity') };
    }

    if (!validateHotkey(hotkey)) {
      return {
        success: false,
        error: mainT('Invalid hotkey format or conflicts with common system shortcuts'),
      };
    }

    if (acceleratorsConflict(runtime.config.popupHotkey, hotkey, process.platform)) {
      return { success: false, error: mainT('Hotkey already assigned to the popup trigger') };
    }

    // Check for conflicts with existing hotkeys first
    // Handle both string (legacy) and object (new) formats
    const existingEntity = findConfiguredEntityHotkey(hotkey, normalizedEntityId);

    if (existingEntity) {
      return hotkeyConflictResult(existingEntity[0]);
    }

    if (runtime.config.globalHotkeys.enabled && usesPortalGlobalShortcuts) {
      await ensurePortalShortcutsBackendInitialized();
    }

    const previousHotkey = runtime.config.globalHotkeys.hotkeys[normalizedEntityId];
    runtime.config.globalHotkeys.hotkeys[normalizedEntityId] = { hotkey, action };
    // On Hyprland the portal only registers a shortcut target; the key itself is a bind the user
    // copies into their Hyprland config, so the renderer must not say the hotkey is set.
    let requiresCompositorBinding = false;

    // Only register if hotkeys are enabled
    if (runtime.config.globalHotkeys.enabled) {
      const registrationResult = portalShortcutsActive
        ? await syncPortalShortcuts({ immediate: true })
        : registerGlobalHotkeys();
      const portalBinding = registrationResult?.bound?.find(
        (entry) => entry.id === PORTAL_ENTITY_SHORTCUT_PREFIX + normalizedEntityId
      );
      requiresCompositorBinding = portalBinding?.requiresCompositorBinding === true;
      let registered = portalShortcutsActive
        ? registrationResult.success && isPortalBindingRegistered(portalBinding)
        : hasLegacyGlobalShortcutFallback && globalShortcut.isRegistered(hotkey);

      // A trigger-less portal bind at runtime (first hotkey ever, or a dismissed
      // approval) must not hard-fail where X grabs would work: engage the session
      // fallback, which re-registers every configured hotkey including the
      // candidate this handler already wrote into config.
      if (
        !registered &&
        portalShortcutsActive &&
        deactivatePortalShortcutsForLegacyFallback(
          `The desktop portal did not assign a trigger for hotkey ${hotkey}.`
        )
      ) {
        registered = globalShortcut.isRegistered(hotkey);
      }

      if (!registered) {
        log.warn(
          `Failed to register hotkey: ${hotkey}. It might be in use or unapproved by the desktop.`
        );
        if (previousHotkey === undefined) {
          delete runtime.config.globalHotkeys.hotkeys[normalizedEntityId];
        } else {
          runtime.config.globalHotkeys.hotkeys[normalizedEntityId] = previousHotkey;
        }
        const rollbackResult = await Promise.resolve(
          portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerGlobalHotkeys()
        );
        const rollbackWarning =
          rollbackResult?.success === false
            ? rollbackResult.error || mainT('Previous hotkey bindings could not be restored')
            : '';
        return {
          success: false,
          error: withRollbackWarning(
            registrationResult?.error ||
              mainT('Hotkey is in use, unsupported, or was not approved by the desktop'),
            rollbackWarning
          ),
          rollbackWarning,
        };
      }
    }

    const persistence = await configStore.apply(null, { origin: 'local' });
    if (!persistence.success) {
      if (previousHotkey === undefined) {
        delete runtime.config.globalHotkeys.hotkeys[normalizedEntityId];
      } else {
        runtime.config.globalHotkeys.hotkeys[normalizedEntityId] = previousHotkey;
      }
      const rollbackResult = await Promise.resolve(
        portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerGlobalHotkeys()
      );
      const rollbackWarning =
        rollbackResult?.success === false
          ? rollbackResult.error || mainT('Previous hotkey bindings could not be restored')
          : '';
      return {
        success: false,
        error: withRollbackWarning(
          mainT('Failed to save hotkey: {{error}}', { error: persistence.error }),
          rollbackWarning
        ),
        rollbackWarning,
      };
    }

    return {
      success: true,
      backend: portalShortcutsActive ? PORTAL_SHORTCUTS_BACKEND : 'globalShortcut',
      requiresCompositorBinding,
    };
  });

  ipcRoutes.handle('unregister-hotkey', async (_sender, entityId) => {
    resumePausedHotkeysForEdit();
    const normalizedEntityId = normalizeIpcEntityIdForKey(entityId);
    if (!normalizedEntityId) {
      return { success: false, error: 'Invalid entity ID' };
    }
    const previousHotkey = runtime.config.globalHotkeys.hotkeys[normalizedEntityId];
    delete runtime.config.globalHotkeys.hotkeys[normalizedEntityId];
    let registrationResult;
    if (portalShortcutsActive && portalShortcutsController) {
      // Close the prior portal session first so this target is removed even if an
      // unrelated remaining accelerator cannot be rebound afterwards.
      await portalShortcutsController.syncShortcuts([]);
      registrationResult = await syncPortalShortcuts({ immediate: true });
    } else {
      registrationResult = await Promise.resolve(registerGlobalHotkeys());
    }
    const persistence = await configStore.apply(null, { origin: 'local' });
    if (!persistence.success) {
      if (previousHotkey !== undefined) {
        runtime.config.globalHotkeys.hotkeys[normalizedEntityId] = previousHotkey;
        const rollbackResult = await Promise.resolve(
          portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerGlobalHotkeys()
        );
        const rollbackWarning =
          rollbackResult?.success === false
            ? rollbackResult.error || mainT('Previous hotkey bindings could not be restored')
            : '';
        return {
          success: false,
          error: withRollbackWarning(
            mainT('Failed to save hotkey removal: {{error}}', { error: persistence.error }),
            rollbackWarning
          ),
          rollbackWarning,
        };
      }
      return {
        success: false,
        error: mainT('Failed to save hotkey removal: {{error}}', { error: persistence.error }),
      };
    }
    return {
      success: true,
      warning:
        registrationResult?.success === false
          ? registrationResult.error ||
            mainT('The hotkey was removed, but another shortcut could not be activated')
          : '',
    };
  });

  ipcRoutes.handle('register-hotkeys', async () => {
    resumePausedHotkeysForEdit();
    if (usesPortalGlobalShortcuts) {
      await ensurePortalShortcutsBackendInitialized();
    }
    // Re-register all hotkeys (useful after config changes)
    const result = await Promise.resolve(
      portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerGlobalHotkeys()
    );
    return result || { success: true };
  });

  // DEPRECATED: Use 'update-config' instead for safer config merging
  // Whole-config replacement cannot preserve main-owned sync gates or encrypted
  // secrets from a sanitized renderer snapshot, so it is intentionally rejected.
  ipcRoutes.handle('save-config', () => {
    return {
      success: false,
      error: 'save-config is no longer supported; use update-config',
      config: sanitizeConfigForRenderer(runtime.config),
    };
  });

  ipcRoutes.handle('toggle-hotkeys', async (_sender, enabled) => {
    resumePausedHotkeysForEdit();
    if (enabled && usesPortalGlobalShortcuts) {
      await ensurePortalShortcutsBackendInitialized();
    }
    const previousEnabled = !!runtime.config.globalHotkeys.enabled;
    runtime.config.globalHotkeys.enabled = !!enabled;

    let registrationResult;
    if (runtime.config.globalHotkeys.enabled) {
      registrationResult = await Promise.resolve(
        portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerGlobalHotkeys()
      );
    } else {
      unregisterGlobalHotkeys();
      if (portalShortcutsActive && portalShortcutsController) {
        await portalShortcutsController.syncShortcuts([]);
        registrationResult = await syncPortalShortcuts({ immediate: true });
      } else {
        registrationResult = { success: true };
      }
    }

    if (registrationResult?.success === false && runtime.config.globalHotkeys.enabled) {
      runtime.config.globalHotkeys.enabled = previousEnabled;
      const rollbackResult = await Promise.resolve(
        portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerGlobalHotkeys()
      );
      const rollbackWarning =
        rollbackResult?.success === false
          ? rollbackResult.error || mainT('Previous hotkey bindings could not be restored')
          : '';
      return {
        ...registrationResult,
        error: withRollbackWarning(
          registrationResult.error || mainT('Failed to activate global hotkeys'),
          rollbackWarning
        ),
        rollbackWarning,
      };
    }
    const persistence = await configStore.apply(null, { origin: 'local' });
    if (!persistence.success) {
      runtime.config.globalHotkeys.enabled = previousEnabled;
      const rollbackResult = await Promise.resolve(
        portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerGlobalHotkeys()
      );
      const rollbackWarning =
        rollbackResult?.success === false
          ? rollbackResult.error || mainT('Previous hotkey bindings could not be restored')
          : '';
      return {
        success: false,
        error: withRollbackWarning(
          mainT('Failed to save hotkey setting: {{error}}', { error: persistence.error }),
          rollbackWarning
        ),
        rollbackWarning,
      };
    }
    return {
      success: true,
      warning:
        registrationResult?.success === false
          ? registrationResult.error ||
            mainT('Global hotkeys were disabled, but another shortcut could not be activated')
          : '',
    };
  });

  ipcRoutes.handle('validate-hotkey', (_sender, hotkey) => {
    return { valid: validateHotkey(hotkey) };
  });

  // Entity Alert IPC Handlers
  ipcRoutes.handle('toggle-alerts', async (_sender, enabled) => {
    const persistence = await configStore.apply(
      (current) => {
        current.entityAlerts.enabled = !!enabled;
      },
      { origin: 'local' }
    );
    if (!persistence.success) {
      return {
        success: false,
        error: mainT('Failed to save alert setting: {{error}}', { error: persistence.error }),
      };
    }
    setupEntityAlerts();
    return { success: true };
  });

  // Whether Home Assistant's own notifications also show as desktop notifications. They are not entity
  // alerts, so this has its own switch, which works with entity alerts off.
  ipcRoutes.handle('set-persistent-notification-toasts', async (_sender, enabled) => {
    const persistence = await configStore.apply(
      (current) => {
        current.entityAlerts.persistentNotifications = !!enabled;
      },
      { origin: 'renderer-setting' }
    );
    if (!persistence.success) {
      return {
        success: false,
        error: mainT('Failed to save alert setting: {{error}}', { error: persistence.error }),
      };
    }
    return { success: true };
  });

  // Popup Hotkey IPC Handlers
  ipcRoutes.handle('register-popup-hotkey', async (_sender, hotkey) => {
    resumePausedHotkeysForEdit();
    if (usesPortalGlobalShortcuts) {
      await ensurePortalShortcutsBackendInitialized();
    }
    if (!hasLegacyGlobalShortcutFallback && !portalShortcutsActive) {
      return {
        success: false,
        error: mainT(
          'The desktop does not provide the Global Shortcuts portal required on Wayland'
        ),
      };
    }
    if (!usesLinuxPopupHotkeyBackend && !runtime.uiohookAvailable) {
      return {
        success: false,
        error: mainT('Popup hotkey feature is not available on this platform'),
      };
    }

    // Validate the hotkey
    if (!validateHotkey(hotkey)) {
      return {
        success: false,
        error: mainT('Invalid hotkey format or conflicts with common system shortcuts'),
      };
    }

    const conflictingEntity = findConfiguredEntityHotkey(hotkey);
    if (conflictingEntity) {
      return hotkeyConflictResult(conflictingEntity[0]);
    }

    // Setting a hotkey is the one moment macOS may show its Accessibility prompt; registering at
    // launch only checks, so a denied app is not asked again every time it starts.
    if (!usesLinuxPopupHotkeyBackend) {
      isAccessibilityGranted({ systemPreferences, prompt: true });
    }

    const previousHotkey = runtime.config.popupHotkey || '';
    if (!portalShortcutsActive) {
      unregisterPopupHotkey();
    }
    runtime.config.popupHotkey = hotkey;
    let registrationResult = await Promise.resolve(
      portalShortcutsActive
        ? syncPortalShortcuts({ immediate: true }).then((result) => {
            if (!result.success) return result;
            const binding = result.bound.find((entry) => entry.id === PORTAL_POPUP_SHORTCUT_ID);
            return isPortalBindingRegistered(binding)
              ? { success: true, backend: PORTAL_SHORTCUTS_BACKEND, binding }
              : {
                  success: false,
                  backend: PORTAL_SHORTCUTS_BACKEND,
                  error: mainT(
                    "The desktop portal did not assign the popup hotkey. Assign it in your system's shortcut settings."
                  ),
                };
          })
        : registerPopupHotkey()
    );

    // Same runtime fallback as entity hotkeys: a portal that will not assign a popup
    // trigger must not hard-fail while X grabs can serve it.
    if (
      !registrationResult.success &&
      registrationResult.backend === PORTAL_SHORTCUTS_BACKEND &&
      deactivatePortalShortcutsForLegacyFallback(
        'The desktop portal did not assign the popup hotkey.'
      )
    ) {
      registrationResult = await Promise.resolve(registerPopupHotkey());
    }

    if (!registrationResult.success) {
      if (!portalShortcutsActive) {
        // A native backend can fail after partially attaching listeners. Always
        // tear down the candidate before restoring (or clearing) the preference.
        await Promise.resolve(unregisterPopupHotkey());
      }
      runtime.config.popupHotkey = previousHotkey;
      let rollbackWarning = '';
      if (previousHotkey) {
        const rollbackResult = await Promise.resolve(
          portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerPopupHotkey()
        );
        if (!rollbackResult.success) {
          log.error('Failed to restore the previous popup hotkey:', rollbackResult.error);
          rollbackWarning =
            rollbackResult.error || mainT('The previous popup hotkey could not be restored');
        }
      }
      return {
        ...registrationResult,
        error: withRollbackWarning(
          registrationResult.error || mainT('Failed to register popup hotkey'),
          rollbackWarning
        ),
        rollbackWarning,
      };
    }

    const persistence = await configStore.apply(null, { origin: 'local' });
    if (!persistence.success) {
      runtime.config.popupHotkey = previousHotkey;
      const rollbackResult = await Promise.resolve(
        portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerPopupHotkey()
      );
      const rollbackWarning =
        rollbackResult?.success === false
          ? rollbackResult.error || mainT('The previous popup hotkey could not be restored')
          : '';
      return {
        success: false,
        error: withRollbackWarning(
          mainT('Failed to save popup hotkey: {{error}}', { error: persistence.error }),
          rollbackWarning
        ),
        rollbackWarning,
      };
    }
    return registrationResult;
  });

  ipcRoutes.handle('unregister-popup-hotkey', async () => {
    resumePausedHotkeysForEdit();
    const previousHotkey = runtime.config.popupHotkey || '';
    runtime.config.popupHotkey = '';
    let unregisterResult;
    if (portalShortcutsActive && portalShortcutsController) {
      // Close the old session first so the removed popup target cannot survive an
      // unrelated failure while rebinding entity shortcuts.
      await portalShortcutsController.syncShortcuts([]);
      unregisterResult = await syncPortalShortcuts({ immediate: true });
    } else {
      unregisterResult = await Promise.resolve(unregisterPopupHotkey());
    }
    const persistence = await configStore.apply(null, { origin: 'local' });
    if (!persistence.success) {
      runtime.config.popupHotkey = previousHotkey;
      const rollbackResult = await Promise.resolve(
        portalShortcutsActive ? syncPortalShortcuts({ immediate: true }) : registerPopupHotkey()
      );
      const rollbackWarning =
        rollbackResult?.success === false
          ? rollbackResult.error || mainT('The previous popup hotkey could not be restored')
          : '';
      return {
        success: false,
        error: withRollbackWarning(
          mainT('Failed to save popup hotkey removal: {{error}}', { error: persistence.error }),
          rollbackWarning
        ),
        rollbackWarning,
      };
    }
    return {
      success: true,
      backend: unregisterResult?.backend,
      warning:
        unregisterResult?.success === false
          ? unregisterResult.error ||
            mainT('The popup hotkey was removed, but another shortcut could not be activated')
          : '',
    };
  });

  /**
   * Starts or ends a hotkey recording. Electron's globalShortcut (and the Linux popup hotkey, which
   * uses it) grabs a chord at the OS level, so while a recorder listens those shortcuts are
   * unregistered: pressing a chord that is already assigned then reaches the recorder, which says
   * so, instead of running that entity's action. Ending the recording registers them again from
   * config. The desktop portal and the keyboard hook do not release keys this way, so their
   * activations are only ignored while a recording runs.
   * @param {boolean} active True when a recorder starts listening, false when it stops.
   * @returns {{success: boolean, active: boolean, error?: string}} success is false when the
   *   shortcuts could not be released or registered again; the renderer tells the user.
   */
  function setHotkeyRecording(active) {
    if (active === hotkeyRecording) return { success: true, active };
    hotkeyRecording = active;
    if (portalShortcutsActive) return { success: true, active };
    const results = [];
    try {
      if (active) {
        unregisterGlobalHotkeys();
        if (usesLinuxPopupHotkeyBackend) results.push(linuxPopupHotkeyController.unregister());
      } else {
        results.push(registerGlobalHotkeys());
        if (
          usesLinuxPopupHotkeyBackend &&
          String(runtime.config?.popupHotkey || '').trim() &&
          !trayQuickActions.areHotkeysPaused()
        ) {
          results.push(linuxPopupHotkeyController.register(runtime.config.popupHotkey));
        }
      }
    } catch (error) {
      results.push({ success: false, error: error?.message || String(error) });
    }
    const failed = results.find((result) => result?.success === false);
    if (!failed) return { success: true, active };
    log.warn(
      `Could not ${active ? 'release' : 'restore'} global hotkeys for recording:`,
      failed.error
    );
    return { success: false, active, error: failed.error || '' };
  }

  ipcRoutes.handle('set-hotkey-recording', (_sender, active) =>
    setHotkeyRecording(active === true)
  );

  ipcRoutes.handle('get-popup-hotkey', () => {
    return { hotkey: runtime.config.popupHotkey || '' };
  });

  ipcRoutes.handle('is-popup-hotkey-available', async () => {
    if (usesPortalGlobalShortcuts) {
      await ensurePortalShortcutsBackendInitialized();
      if (portalShortcutsActive) return true;
      // Without the portal, native Wayland has no popup hotkey at all, while the forced-XWayland
      // default keeps the partial globalShortcut fallback below.
      if (!hasLegacyGlobalShortcutFallback) return false;
    }
    return usesLinuxPopupHotkeyBackend || runtime.uiohookAvailable;
  });

  // Global Hotkey Management
  //
  // Coverage across Linux desktops (no native input hook — uiohook crashed Linux, see 3.7.2):
  //   - X11 sessions: Electron globalShortcut (works, invisible to the compositor's settings).
  //   - Wayland sessions: KWin/Mutter own global shortcuts whichever Ozone backend renders —
  //     globalShortcut is a silent no-op on native Wayland, and under the forced-XWayland
  //     default its XGrabKey grabs only fire while another X11 client has focus — so entity +
  //     popup hotkeys are routed through the XDG GlobalShortcuts portal instead. Bound
  //     shortcuts then show up in the compositor's shortcut settings.
  //   - Wayland without a GlobalShortcuts portal (some wlroots compositors): native Wayland
  //     gets no global hotkeys but degrades gracefully; forced XWayland keeps the partial
  //     globalShortcut grabs.
  // Windows/macOS are unaffected and keep globalShortcut.
  const PORTAL_ENTITY_SHORTCUT_PREFIX = 'entity.';

  const PORTAL_POPUP_SHORTCUT_ID = 'popup-toggle';

  const PORTAL_SYNC_DEBOUNCE_MS = 25;

  const PORTAL_RECONNECT_DELAY_MS = 5000;

  let portalShortcutsController = null;

  let portalShortcutsActive = false;

  let portalShortcutsInitPromise = null;

  let portalSyncTimer = null;

  let portalReconnectTimer = null;

  let portalReconnectAttempts = 0;

  let portalSyncWaiters = [];

  let lastDesktopShortcutActivation = null;

  function handlePortalShortcutActivated(shortcutId) {
    lastDesktopShortcutActivation = { id: shortcutId, at: new Date().toISOString() };
    log.info(`Portal shortcut activated: ${shortcutId}`);
    // A Hyprland bind lives in the compositor's config, so it can still fire while paused.
    if (trayQuickActions.areHotkeysPaused()) return;
    // The portal keeps its binds while a recorder listens; their activations are dropped instead.
    if (hotkeyRecording) return;
    if (shortcutId === PORTAL_POPUP_SHORTCUT_ID) {
      // A stale portal session can emit briefly after an unregister/rebind
      // failure. Persisted config is authoritative, so a removed shortcut is
      // inert even if that old session still exists.
      if (!String(runtime.config?.popupHotkey || '').trim()) return;
      linuxPopupHotkeyController.handleShortcut();
      return;
    }
    if (!shortcutId.startsWith(PORTAL_ENTITY_SHORTCUT_PREFIX)) return;
    if (!runtime.config?.globalHotkeys?.enabled) return;

    const entityId = shortcutId.slice(PORTAL_ENTITY_SHORTCUT_PREFIX.length);
    // Config decides here too: a removed hotkey, or one that cannot act, is inert.
    const live = liveEntityHotkeys(runtime.config.globalHotkeys.hotkeys).find(
      ([id]) => id === entityId
    );
    if (!live) return;
    const { hotkey, action } = live[1];
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      runtime.mainWindow.webContents.send('hotkey-triggered', { entityId, hotkey, action });
    }
  }

  // Hyprland binds name the portal app id verbatim, so the 3.11 rename would have
  // silently orphaned every bind written for the old id. Extra sessions under the
  // retired ids keep those binds working; the first activation through one logs
  // the exact replacement and the shortcuts panel repeats it.
  let legacyPortalShortcutsControllers = [];

  let lastLegacyDesktopShortcutActivation = null;

  const legacyPortalNoticesLogged = new Set();

  function handleLegacyPortalShortcutActivated(legacyAppId, shortcutId) {
    const shortcut = collectPortalShortcuts().find((candidate) => candidate.id === shortcutId);
    const notice = legacyPortalBindingNotice({
      legacyAppId,
      id: shortcutId,
      accelerator: shortcut?.accelerator || '',
    });
    lastLegacyDesktopShortcutActivation = {
      legacyAppId,
      id: shortcutId,
      at: new Date().toISOString(),
      binding: shortcut ? hyprlandBinding(shortcut.accelerator, shortcutId) : '',
      notice,
    };
    if (!legacyPortalNoticesLogged.has(shortcutId)) {
      legacyPortalNoticesLogged.add(shortcutId);
      log.warn(notice);
    }
    handlePortalShortcutActivated(shortcutId);
  }

  function closeLegacyPortalShortcutsControllers() {
    legacyPortalShortcutsControllers.splice(0).forEach(({ controller }) => {
      void controller.close();
    });
  }

  function initLegacyPortalShortcutsControllers() {
    closeLegacyPortalShortcutsControllers();
    if (!isHyprland() || IS_ISOLATED_PROFILE || IS_SMOKE_TEST_MODE) return;
    LEGACY_PORTAL_APP_IDS.forEach((legacyAppId) => {
      // The primary controller already narrates availability and binding; a
      // second copy of those lines would read as a second app.
      const quietLog = {
        info: (message) => log.debug(`[legacy ${legacyAppId}] ${message}`),
        debug: (message) => log.debug(`[legacy ${legacyAppId}] ${message}`),
        warn: (message) => log.debug(`[legacy ${legacyAppId}] ${message}`),
        error: (...args) => log.warn(`[legacy ${legacyAppId}]`, ...args),
      };
      try {
        const controller = createPortalGlobalShortcutsController({
          log: quietLog,
          appId: legacyAppId,
          // Without a launcher for the retired id the registry rejects it; the
          // session must then not be created at all, or the portal would derive
          // the current id from our scope and Hyprland would fire twice.
          requireRegistry: true,
          onConnectionLost: schedulePortalConnectionRecovery,
          onActivated: (shortcutId) => handleLegacyPortalShortcutActivated(legacyAppId, shortcutId),
        });
        legacyPortalShortcutsControllers.push({ appId: legacyAppId, controller });
      } catch (error) {
        log.debug(`Legacy portal app id ${legacyAppId} unavailable: ${error?.message || error}`);
      }
    });
  }

  function syncLegacyPortalShortcuts(shortcuts) {
    legacyPortalShortcutsControllers.forEach(({ appId, controller }) => {
      controller
        .syncShortcuts(shortcuts)
        .then((result) => {
          if (!result.success) {
            log.debug(`Legacy portal app id ${appId} not bound: ${result.error}`);
          }
        })
        .catch((error) => {
          log.debug(`Legacy portal app id ${appId} sync failed: ${error?.message || error}`);
        });
    });
  }

  function collectPortalShortcuts() {
    const shortcuts = [];
    // Paused from the tray: binding nothing closes the portal session, which frees every key.
    if (trayQuickActions.areHotkeysPaused()) return shortcuts;
    if (runtime.config?.globalHotkeys?.enabled) {
      liveEntityHotkeys(runtime.config.globalHotkeys.hotkeys).forEach(
        ([entityId, { hotkey, action }]) => {
          shortcuts.push({
            id: PORTAL_ENTITY_SHORTCUT_PREFIX + entityId,
            // Shown in the desktop's shortcut settings. Sent with every bind, so a
            // language change applies the next time the shortcuts are rebound.
            description: describeEntityShortcut(entityId, action),
            accelerator: hotkey,
          });
        }
      );
    }
    const popupHotkey =
      typeof runtime.config?.popupHotkey === 'string' ? runtime.config.popupHotkey.trim() : '';
    if (popupHotkey) {
      shortcuts.push({
        id: PORTAL_POPUP_SHORTCUT_ID,
        description: mainT('Show or hide the widget window'),
        accelerator: popupHotkey,
      });
    }
    return shortcuts;
  }

  // What an entity hotkey does, as the desktop's shortcut settings list it: the action it runs, which
  // for a lock saved as a toggle by an older version is Lock. Every action but turning on and off was
  // called Toggle there, so an Unlock hotkey read "Toggle lock.back_door".
  function describeEntityShortcut(entityId, action) {
    const vars = { entity: entityId };
    switch (resolveEntityHotkeyAction(entityId, action)) {
      case 'turn_on':
        return mainT('Turn on {{entity}}', vars);
      case 'turn_off':
        return mainT('Turn off {{entity}}', vars);
      case 'lock':
        return mainT('Lock {{entity}}', vars);
      case 'unlock':
        return mainT('Unlock {{entity}}', vars);
      case 'open':
        return mainT('Open {{entity}}', vars);
      case 'close':
        return mainT('Close {{entity}}', vars);
      case 'press':
        return mainT('Press {{entity}}', vars);
      case 'trigger':
        return mainT('Trigger {{entity}}', vars);
      case 'brightness_up':
        return mainT('Brighten {{entity}}', vars);
      case 'brightness_down':
        return mainT('Dim {{entity}}', vars);
      case 'increase_speed':
        return mainT('Speed up {{entity}}', vars);
      case 'decrease_speed':
        return mainT('Slow down {{entity}}', vars);
      default:
        return mainT('Toggle {{entity}}', vars);
    }
  }

  function reportPortalShortcutSyncResult(result, shortcuts) {
    if (result.success) {
      if (result.bound.length) {
        const summary = result.bound
          .map((entry) => `${entry.id} -> ${entry.trigger || 'unset'}`)
          .join(', ');
        log.info(`Portal shortcuts bound: ${summary}`);
      }
      // A bind the user once dismissed stays approved with no active trigger; the
      // desktop reuses that saved state on every rebind without showing its dialog
      // again, so the only fix is assigning keys in the system shortcut settings.
      const unset = result.bound.filter((entry) => !isPortalBindingRegistered(entry));
      if (unset.length) {
        log.warn(
          `Portal shortcuts have no active trigger: ${unset.map((entry) => entry.id).join(', ')}. ` +
            'Assign them in your desktop\'s shortcut settings (e.g. KDE System Settings -> Shortcuts -> "HA Desktop Widget").'
        );
        if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
          unset.forEach((entry) => {
            if (entry.id.startsWith(PORTAL_ENTITY_SHORTCUT_PREFIX)) {
              const entityId = entry.id.slice(PORTAL_ENTITY_SHORTCUT_PREFIX.length);
              const shortcut = shortcuts.find((candidate) => candidate.id === entry.id);
              runtime.mainWindow.webContents.send('hotkey-registration-failed', {
                entityId,
                hotkey: shortcut?.accelerator || '',
              });
            }
          });
        }
      }
      return result;
    }

    log.warn(`Portal shortcut binding failed: ${result.error}`);
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      shortcuts.forEach((shortcut) => {
        if (shortcut.id.startsWith(PORTAL_ENTITY_SHORTCUT_PREFIX)) {
          runtime.mainWindow.webContents.send('hotkey-registration-failed', {
            entityId: shortcut.id.slice(PORTAL_ENTITY_SHORTCUT_PREFIX.length),
            hotkey: shortcut.accelerator,
          });
        }
      });
    }
    return result;
  }

  async function flushPortalShortcutSync() {
    if (portalSyncTimer) {
      clearTimeout(portalSyncTimer);
      portalSyncTimer = null;
    }
    const waiters = portalSyncWaiters;
    portalSyncWaiters = [];
    const shortcuts = collectPortalShortcuts();
    let result;

    try {
      result = await portalShortcutsController.syncShortcuts(shortcuts);
    } catch (error) {
      result = {
        success: false,
        backend: PORTAL_SHORTCUTS_BACKEND,
        bound: [],
        error: error?.message || String(error),
      };
    }
    // How many shortcuts this flush actually submitted; consumers must not re-derive
    // it from config, which can change during the bind round trip.
    result.requested = shortcuts.length;
    // Best effort and off the critical path: the primary result is what callers await.
    syncLegacyPortalShortcuts(shortcuts);

    // Reporting must never leave the waiters unresolved: a throw here (e.g. a renderer
    // destroyed between the isDestroyed check and the send) would otherwise deadlock
    // every caller awaiting this flush.
    try {
      reportPortalShortcutSyncResult(result, shortcuts);
    } catch (error) {
      log.warn('Portal shortcut sync reporting failed:', error?.message || error);
    }
    waiters.forEach((resolve) => resolve(result));
    return result;
  }

  // Debounced so back-to-back register/unregister calls collapse into one portal
  // rebind. Callers that need transactional registration can request an immediate
  // flush and await the portal's actual bind result.
  function syncPortalShortcuts({ immediate = false } = {}) {
    if (!portalShortcutsActive || !portalShortcutsController) {
      return Promise.resolve({
        success: false,
        backend: PORTAL_SHORTCUTS_BACKEND,
        bound: [],
        error: mainT('Global shortcuts portal is unavailable'),
      });
    }

    const completion = new Promise((resolve) => {
      portalSyncWaiters.push(resolve);
    });
    if (portalSyncTimer) clearTimeout(portalSyncTimer);
    if (immediate) {
      void flushPortalShortcutSync();
    } else {
      portalSyncTimer = setTimeout(() => {
        void flushPortalShortcutSync();
      }, PORTAL_SYNC_DEBOUNCE_MS);
    }
    return completion;
  }

  function schedulePortalConnectionRecovery() {
    if (
      runtime.isQuitting ||
      !usesPortalGlobalShortcuts ||
      portalShortcutsFallbackLatched ||
      portalReconnectTimer
    )
      return;
    const delay = Math.min(
      PORTAL_RECONNECT_DELAY_MS * 2 ** Math.min(portalReconnectAttempts++, 5),
      30000
    );
    portalReconnectTimer = setTimeout(async () => {
      portalReconnectTimer = null;
      if (runtime.isQuitting || portalShortcutsFallbackLatched) return;
      if (portalShortcutsActive && portalShortcutsController) {
        const result = await syncPortalShortcuts({ immediate: true });
        if (result.success) portalReconnectAttempts = 0;
        else if (result.retryable !== false) schedulePortalConnectionRecovery();
      } else {
        await ensurePortalShortcutsBackendInitialized();
      }
    }, delay);
    portalReconnectTimer.unref?.();
  }

  // Once the portal has demonstrated it will not assign triggers, re-running init on a
  // later hotkey IPC would tear the working X grabs down again for the length of a
  // BindShortcuts round trip (minutes, if the compositor shows an approval dialog), so
  // the fallback is sticky for the rest of the session; the portal gets a fresh chance
  // on the next launch.
  let portalShortcutsFallbackLatched = false;

  // A bind the user once dismissed stays approved with no trigger, and rebinding never
  // re-prompts, so a portal that assigns nothing would leave every hotkey inert. Under
  // forced XWayland the partial X-grab fallback beats that; native Wayland has no
  // fallback, so there the portal always stays active for its recovery paths. Returns
  // whether the fallback was (already) engaged.
  function deactivatePortalShortcutsForLegacyFallback(reason) {
    if (!hasLegacyGlobalShortcutFallback || isHyprland()) return false;
    if (portalShortcutsFallbackLatched) return true;
    portalShortcutsFallbackLatched = true;
    portalShortcutsActive = false;
    log.warn(
      `${reason} Falling back to X11 grabs for this session. Assign the shortcuts in ` +
        "your desktop's shortcut settings and restart the app to use the portal instead."
    );
    if (portalSyncTimer) {
      clearTimeout(portalSyncTimer);
      portalSyncTimer = null;
    }
    if (portalReconnectTimer) {
      clearTimeout(portalReconnectTimer);
      portalReconnectTimer = null;
    }
    portalSyncWaiters.splice(0).forEach((resolve) =>
      resolve({
        success: false,
        backend: PORTAL_SHORTCUTS_BACKEND,
        bound: [],
        error: mainT('The desktop portal did not assign active shortcut triggers'),
      })
    );
    if (portalShortcutsController) {
      void portalShortcutsController.close();
      portalShortcutsController = null;
    }
    closeLegacyPortalShortcutsControllers();
    registerGlobalHotkeys();
    void registerPopupHotkey();
    return true;
  }

  // On a Wayland session, switch entity + popup hotkeys onto the portal. No-op (keeping the
  // globalShortcut path) on X11, non-Linux, or when the compositor lacks the portal.
  async function initPortalShortcutsBackend() {
    if (!usesPortalGlobalShortcuts || portalShortcutsFallbackLatched) return;
    try {
      portalShortcutsController = createPortalGlobalShortcutsController({
        log,
        onActivated: handlePortalShortcutActivated,
        onConnectionLost: schedulePortalConnectionRecovery,
      });
      if (!(await portalShortcutsController.isAvailable())) {
        log.info(
          'GlobalShortcuts portal unavailable on this Wayland compositor; global hotkeys may not work here'
        );
        void portalShortcutsController.close();
        portalShortcutsController = null;
        schedulePortalConnectionRecovery();
        return;
      }
      portalShortcutsActive = true;
      log.info('Using XDG GlobalShortcuts portal for global hotkeys (Wayland session)');
      initLegacyPortalShortcutsControllers();
      // Drop the no-op globalShortcut registrations and rebind through the portal.
      unregisterGlobalHotkeys();
      linuxPopupHotkeyController.unregister();
      const syncResult = await syncPortalShortcuts({ immediate: true });
      // syncResult.requested counts the shortcuts the flush actually submitted (config
      // can change during the bind round trip). One assigned trigger keeps the portal:
      // it is demonstrably approved and usable, the remaining triggers stay assignable
      // in system settings, and the X grabs it would trade for are equally partial.
      if (!syncResult.success && syncResult.retryable !== false) schedulePortalConnectionRecovery();
      if (syncResult.success) portalReconnectAttempts = 0;
      const portalBoundNoTriggers =
        (syncResult.requested || 0) > 0 &&
        (!syncResult.success || !(syncResult.bound || []).some(isPortalBindingRegistered));
      if (portalBoundNoTriggers) {
        deactivatePortalShortcutsForLegacyFallback(
          'The GlobalShortcuts portal assigned no active triggers.'
        );
      }
    } catch (error) {
      portalShortcutsActive = false;
      schedulePortalConnectionRecovery();
      closeLegacyPortalShortcutsControllers();
      if (portalShortcutsController) {
        try {
          void portalShortcutsController.close();
        } catch {
          // best-effort teardown
        }
        portalShortcutsController = null;
      }
      // The try block may already have dropped the X grabs; put them back where the
      // platform has them.
      if (hasLegacyGlobalShortcutFallback) {
        try {
          registerGlobalHotkeys();
          void registerPopupHotkey();
        } catch (restoreError) {
          log.warn(
            'Failed to restore legacy hotkeys after portal init error:',
            restoreError?.message || restoreError
          );
        }
        log.warn(
          'GlobalShortcuts portal init failed; falling back to globalShortcut:',
          error?.message || error
        );
      } else {
        log.warn('GlobalShortcuts portal init failed:', error?.message || error);
      }
    }
  }

  function ensurePortalShortcutsBackendInitialized() {
    if (!usesPortalGlobalShortcuts || portalShortcutsFallbackLatched) {
      return Promise.resolve(false);
    }
    if (portalShortcutsInitPromise) {
      // While an init is still binding, callers must await its trigger-check decision
      // rather than trusting the transient portalShortcutsActive flag.
      return portalShortcutsInitPromise;
    }
    if (portalShortcutsActive && portalShortcutsController) {
      return Promise.resolve(true);
    }
    if (!portalShortcutsInitPromise) {
      portalShortcutsInitPromise = initPortalShortcutsBackend()
        .then(
          () => portalShortcutsActive,
          (error) => {
            log.warn('Portal shortcut startup initialization failed:', error?.message || error);
            schedulePortalConnectionRecovery();
            return false;
          }
        )
        .finally(() => {
          // Coalesce concurrent initialization, but never cache a stale result.
          portalShortcutsInitPromise = null;
        });
    }
    return portalShortcutsInitPromise;
  }

  function registerGlobalHotkeys() {
    if (portalShortcutsActive) {
      return syncPortalShortcuts();
    }
    unregisterGlobalHotkeys();
    if (!runtime.config.globalHotkeys.enabled || trayQuickActions.areHotkeysPaused()) {
      return { success: true, backend: 'globalShortcut' };
    }
    // A recorder is listening: the chords stay free for it, and ending the recording registers them.
    if (hotkeyRecording) {
      return { success: true, backend: 'globalShortcut' };
    }
    if (!hasLegacyGlobalShortcutFallback) {
      return {
        success: false,
        backend: PORTAL_SHORTCUTS_BACKEND,
        error: mainT(
          'The desktop does not provide the Global Shortcuts portal required on Wayland'
        ),
      };
    }

    // Register each configured hotkey
    let allRegistered = true;
    liveEntityHotkeys(runtime.config.globalHotkeys.hotkeys).forEach(
      ([entityId, { hotkey, action }]) => {
        try {
          const success = globalShortcut.register(hotkey, () => {
            if (hotkeyRecording) return;
            // Send hotkey event to renderer process
            if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
              runtime.mainWindow.webContents.send('hotkey-triggered', { entityId, hotkey, action });
            }
          });

          if (!success) {
            allRegistered = false;
            log.warn(`Failed to register hotkey: ${hotkey} for entity: ${entityId}`);
            if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
              runtime.mainWindow.webContents.send('hotkey-registration-failed', {
                entityId,
                hotkey,
              });
            }
          } else {
            registeredEntityHotkeyAccelerators.add(hotkey);
            log.info(`Registered hotkey: ${hotkey} for entity: ${entityId}`);
          }
        } catch (error) {
          allRegistered = false;
          log.error(`Error registering hotkey ${hotkey} for entity ${entityId}:`, error);
        }
      }
    );
    return {
      success: allRegistered,
      backend: 'globalShortcut',
      error: allRegistered ? '' : mainT('One or more entity hotkeys could not be registered'),
    };
  }

  function unregisterGlobalHotkeys() {
    if (portalShortcutsActive) {
      // Portal binds follow the current config; a sync after the caller updates config
      // drops whatever is no longer configured or enabled.
      syncPortalShortcuts();
    }
    registeredEntityHotkeyAccelerators.forEach((accelerator) => {
      try {
        globalShortcut.unregister(accelerator);
      } catch (error) {
        log.warn(`Failed to unregister entity hotkey ${accelerator}:`, error.message);
      }
    });
    registeredEntityHotkeyAccelerators.clear();
  }

  // Whether an accelerator may become a global hotkey on this platform; src/accelerators.cjs holds
  // the rules (one key plus Ctrl, Alt or Meta, not a system shortcut) so the recorders agree.
  function validateHotkey(hotkey) {
    return validateAccelerator(hotkey, process.platform).valid;
  }

  // The failure for a hotkey another entity already holds. Main only knows the entity id (the names
  // live in the renderer), so the text names the custom name when there is one and the result carries
  // the id, which lets the renderer say the friendly name and point at the row.
  function hotkeyConflictResult(entityId) {
    return {
      success: false,
      error: entityId
        ? mainT('Hotkey already assigned to {{entity}}', {
            entity: runtime.config?.customEntityNames?.[entityId] || entityId,
          })
        : mainT('Hotkey already assigned to another action'),
      conflictEntityId: entityId || '',
    };
  }

  // Command+K, Super+K and Win+K are one chord, so the comparison goes through the shared model
  // instead of lower-casing the text. A saved hotkey that cannot act (one an earlier version let a
  // sensor take) holds no chord.
  function findConfiguredEntityHotkey(hotkey, excludedEntityId = '') {
    if (!hotkey || typeof hotkey !== 'string') return null;

    return (
      liveEntityHotkeys(runtime.config?.globalHotkeys?.hotkeys).find(
        ([entityId, { hotkey: configuredHotkey }]) =>
          entityId !== excludedEntityId &&
          acceleratorsConflict(configuredHotkey, hotkey, process.platform)
      ) || null
    );
  }

  // Popup Hotkey Management
  function acceleratorToUIOhookKey(accelerator) {
    if (!runtime.uiohookAvailable) return null;
    const parts = acceleratorToUiohookParts(accelerator, process.platform);
    if (!parts) return null;

    // uiohook names the number-row digits '0'..'9' and the arrows ArrowUp..ArrowRight, so a name the
    // library does not have is looked up rather than assumed.
    const keycode = runtime.UiohookKey[parts.keyName];
    if (!keycode) {
      log.warn(`Unknown key in accelerator: ${accelerator}`);
      return null;
    }

    const { ctrl, alt, shift, meta } = parts;
    return { keycode, ctrl, alt, shift, meta };
  }

  /**
   * Register and enable the configured popup hotkey, replacing any previous handlers.
   *
   * Linux uses Electron globalShortcut with press and toggle behavior. Other platforms use uiohook
   * for hold/release detection.
   */
  function cleanupUiohookPopupHotkeyRuntime() {
    let cleanupError = null;
    const removeHandler = (eventName, handler) => {
      if (!handler || !runtime.uiohookAvailable) return;
      try {
        runtime.uIOhook.off(eventName, handler);
      } catch (error) {
        cleanupError ||= error;
        log.warn(`Failed to remove popup ${eventName} handler:`, error.message);
      }
    };

    removeHandler('keydown', popupHotkeyKeydownHandler);
    removeHandler('keyup', popupHotkeyKeyupHandler);
    popupHotkeyKeydownHandler = null;
    popupHotkeyKeyupHandler = null;

    if (uIOhookRunning && runtime.uiohookAvailable) {
      try {
        runtime.uIOhook.stop();
        log.info('uIOhook stopped, popup hotkey unregistered');
      } catch (error) {
        cleanupError ||= error;
        log.warn('Failed to stop uIOhook while cleaning up popup hotkey:', error.message);
      } finally {
        uIOhookRunning = false;
      }
    }

    popupHotkeyConfig = null;
    runtime.popupHotkeyPressed = false;
    _popupHotkeyWindowVisible = false;
    return cleanupError
      ? { success: false, backend: 'uiohook', error: cleanupError?.message || String(cleanupError) }
      : { success: true, backend: 'uiohook' };
  }

  function registerPopupHotkey() {
    if (!runtime.config.popupHotkey || runtime.config.popupHotkey.trim() === '') {
      log.debug('No popup hotkey configured, cleaning up');
      return unregisterPopupHotkey();
    }
    if (trayQuickActions.areHotkeysPaused()) {
      log.debug('Hotkeys are paused from the tray; the popup hotkey stays free');
      return unregisterPopupHotkey();
    }

    if (portalShortcutsActive) {
      return syncPortalShortcuts().then((result) => {
        if (!result.success) return result;
        const popupBinding = result.bound.find((entry) => entry.id === PORTAL_POPUP_SHORTCUT_ID);
        if (!isPortalBindingRegistered(popupBinding)) {
          return {
            success: false,
            backend: PORTAL_SHORTCUTS_BACKEND,
            error: mainT(
              "The desktop portal did not assign the popup hotkey. Assign it in your system's shortcut settings."
            ),
          };
        }
        return { success: true, backend: PORTAL_SHORTCUTS_BACKEND, binding: popupBinding };
      });
    }

    if (!hasLegacyGlobalShortcutFallback) {
      return {
        success: false,
        backend: PORTAL_SHORTCUTS_BACKEND,
        error: mainT(
          'The desktop does not provide the Global Shortcuts portal required on Wayland'
        ),
      };
    }

    if (usesLinuxPopupHotkeyBackend) {
      return linuxPopupHotkeyController.register(runtime.config.popupHotkey);
    }

    if (!runtime.uiohookAvailable) {
      log.warn('Cannot register popup hotkey: uiohook-napi not available on this platform');
      return {
        success: false,
        backend: 'uiohook',
        error: mainT('Popup hotkey feature is not available on this platform'),
      };
    }

    if (!isAccessibilityGranted({ systemPreferences })) {
      log.warn('The popup hotkey needs the macOS Accessibility permission, which is not granted');
      return {
        success: false,
        backend: 'uiohook',
        error: mainT(
          'Allow HA Desktop Widget in System Settings > Privacy & Security > Accessibility, then set the hotkey again'
        ),
      };
    }

    const hotkeyConfig = acceleratorToUIOhookKey(runtime.config.popupHotkey);
    if (!hotkeyConfig) {
      log.warn(`Failed to parse popup hotkey: ${runtime.config.popupHotkey}`);
      return { success: false, backend: 'uiohook', error: mainT('Unsupported popup hotkey') };
    }

    try {
      // Remove old event handlers before registering new ones
      if (popupHotkeyKeydownHandler) {
        runtime.uIOhook.off('keydown', popupHotkeyKeydownHandler);
        log.debug('Removed old keydown handler');
      }
      if (popupHotkeyKeyupHandler) {
        runtime.uIOhook.off('keyup', popupHotkeyKeyupHandler);
        log.debug('Removed old keyup handler');
      }

      popupHotkeyConfig = hotkeyConfig;

      // Create new event handlers
      popupHotkeyKeydownHandler = (event) => {
        if (!popupHotkeyConfig) return;
        // The keyboard hook does not take the key away, so the recorder sees it; it just must not act.
        if (hotkeyRecording) return;

        const { keycode, ctrl, alt, shift, meta } = popupHotkeyConfig;

        // Debug logging
        log.debug(
          `Popup hotkey event: keycode=${event.keycode}, ctrl=${event.ctrlKey}, alt=${event.altKey}, shift=${event.shiftKey}, meta=${event.metaKey}`
        );
        log.debug(
          `Expected config: keycode=${keycode}, ctrl=${ctrl}, alt=${alt}, shift=${shift}, meta=${meta}`
        );

        // Check if this is our hotkey - use Boolean coercion to handle undefined values
        if (
          event.keycode === keycode &&
          Boolean(event.ctrlKey) === ctrl &&
          Boolean(event.altKey) === alt &&
          Boolean(event.shiftKey) === shift &&
          Boolean(event.metaKey) === meta
        ) {
          if (runtime.config.popupHotkeyToggleMode) {
            // Smart toggle mode: only hide if window is visible AND focused, otherwise bring to top
            if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
              const isVisible = runtime.mainWindow.isVisible();
              const isFocused = runtime.mainWindow.isFocused();
              const now = Date.now();

              // Use timestamp to prevent hiding immediately after showing (debounce 300ms)
              // This handles edge cases where focus detection is unreliable
              const recentlyShown =
                popupHotkeyLastShownTime && now - popupHotkeyLastShownTime < 300;

              log.debug(
                `Popup hotkey: visible=${isVisible}, focused=${isFocused}, recentlyShown=${recentlyShown}`
              );

              if (isVisible && isFocused && !recentlyShown) {
                // Window is already visible and focused (and not recently shown) - hide it
                log.info('Popup hotkey toggle: window is focused, hiding...');
                popupWindowPresenter.hidePopup(runtime.mainWindow);
                _popupHotkeyWindowVisible = false;
                popupHotkeyLastShownTime = null;
                log.debug('Popup hotkey toggle - window hidden');
              } else {
                // Window is hidden, minimized, not focused, or was just shown - bring to top
                log.info('Popup hotkey toggle: bringing window to top...');

                // The raise is held until the next toggle hides the window, otherwise a
                // full-screen video takes the z-order back and the popup disappears.
                popupWindowPresenter.showAboveFullScreen(runtime.mainWindow);

                _popupHotkeyWindowVisible = true;
                popupHotkeyLastShownTime = now;
                log.debug('Popup hotkey toggle - window shown above full-screen windows');
              }
            }
          } else {
            // Hold mode (existing behavior): only process if not already pressed
            if (runtime.popupHotkeyPressed) return;

            runtime.popupHotkeyPressed = true;
            log.info('Popup hotkey matched! Bringing window to front...');

            if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
              popupWindowPresenter.showAboveFullScreen(runtime.mainWindow);
              log.debug('Popup hotkey pressed - window brought to front');
            }
          }
        }
      };

      popupHotkeyKeyupHandler = (event) => {
        if (!popupHotkeyConfig) return;

        // In toggle mode, keyup is ignored
        if (runtime.config.popupHotkeyToggleMode) return;

        // Hold mode: only process if hotkey was pressed
        if (!runtime.popupHotkeyPressed) return;

        const { keycode } = popupHotkeyConfig;

        // Debug logging
        log.debug(`Popup hotkey keyup: keycode=${event.keycode}, expected=${keycode}`);

        // Check if this is our hotkey being released
        if (event.keycode === keycode) {
          runtime.popupHotkeyPressed = false;
          log.info('Popup hotkey released! Restoring window state...');

          if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
            // Hide window if setting is enabled (Issue #21)
            if (runtime.config.popupHotkeyHideOnRelease) {
              popupWindowPresenter.hidePopup(runtime.mainWindow);
              log.debug('Popup hotkey released - window hidden');
            } else {
              // Hold mode ends the raise on release, dropping back to the user's
              // always-on-top preference rather than a stale snapshot of it.
              popupWindowPresenter.releaseElevation(runtime.mainWindow);
              log.debug('Popup hotkey released - window state restored');
              windowAutoHide.handleBlur();
            }
          }
        }
      };

      // Start uIOhook if not already started
      if (!uIOhookRunning) {
        runtime.uIOhook.start();
        uIOhookRunning = true;
        log.info('uIOhook started for popup hotkey');
      }

      // Register the new event handlers
      runtime.uIOhook.on('keydown', popupHotkeyKeydownHandler);
      runtime.uIOhook.on('keyup', popupHotkeyKeyupHandler);

      log.info(`Popup hotkey registered: ${runtime.config.popupHotkey}`);
      return { success: true, backend: 'uiohook' };
    } catch (error) {
      log.error('Failed to register popup hotkey:', error);
      cleanupUiohookPopupHotkeyRuntime();
      return { success: false, backend: 'uiohook', error: error?.message || String(error) };
    }
  }

  /**
   * Unregisters the configured popup hotkey and clears its runtime state.
   *
   * Removes any registered keydown/keyup handlers, stops the uIOhook listener if it is running, and resets related popup-hotkey state flags.
   *
   * Does nothing when the native uiohook integration is unavailable.
   */
  function unregisterPopupHotkey() {
    if (portalShortcutsActive) {
      return syncPortalShortcuts();
    }

    if (usesLinuxPopupHotkeyBackend) {
      return linuxPopupHotkeyController.unregister();
    }

    if (!runtime.uiohookAvailable) {
      popupHotkeyConfig = null;
      runtime.popupHotkeyPressed = false;
      _popupHotkeyWindowVisible = false;
      return { success: true, backend: 'uiohook' };
    }

    return cleanupUiohookPopupHotkeyRuntime();
  }

  function stop() {
    clearTimeout(portalReconnectTimer);
    portalReconnectTimer = null;
    if (portalShortcutsController) {
      portalShortcutsActive = false;
      if (portalSyncTimer) {
        clearTimeout(portalSyncTimer);
        portalSyncTimer = null;
      }
      if (portalReconnectTimer) {
        clearTimeout(portalReconnectTimer);
        portalReconnectTimer = null;
      }
      const shutdownPortalResult = {
        success: false,
        backend: PORTAL_SHORTCUTS_BACKEND,
        bound: [],
        error: 'Application is shutting down',
      };
      portalSyncWaiters.splice(0).forEach((resolve) => resolve(shutdownPortalResult));
      void portalShortcutsController.close();
      portalShortcutsController = null;
    }
    closeLegacyPortalShortcutsControllers();
    unregisterGlobalHotkeys();
    unregisterPopupHotkey();
  }

  return {
    stop,
    setHotkeyRecording,
    collectPortalShortcuts,
    syncPortalShortcuts,
    ensurePortalShortcutsBackendInitialized,
    registerGlobalHotkeys,
    registerPopupHotkey,
    get portalShortcutsActive() {
      return portalShortcutsActive;
    },
    get lastDesktopShortcutActivation() {
      return lastDesktopShortcutActivation;
    },
    get lastLegacyDesktopShortcutActivation() {
      return lastLegacyDesktopShortcutActivation;
    },
  };
}

module.exports = { createHotkeysController };
