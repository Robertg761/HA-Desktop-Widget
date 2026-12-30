/** Watch development assets and reload windows when the renderer is ready. */
const path = require('path');
const fs = require('fs');
const log = require('electron-log');

function createDevReloadController(runtime) {
  const { IS_DEV_MODE, desktopPinWindows, appRoot } = runtime;

  const DEV_RENDERER_BUNDLE_PATH = path.join(appRoot, 'dist-renderer', 'renderer.bundle.js');
  const DEV_RELOAD_DEBOUNCE_MS = 220;
  const DEV_RELOAD_RETRY_MS = 160;
  const DEV_RELOAD_MAX_RETRIES = 20;
  const devReloadWatchers = [];

  let devReloadTimer = null;

  let devReloadWatchersStarted = false;

  function closeDevReloadWatchers() {
    if (devReloadTimer) {
      clearTimeout(devReloadTimer);
      devReloadTimer = null;
    }

    while (devReloadWatchers.length) {
      const watcher = devReloadWatchers.pop();
      try {
        watcher?.close?.();
      } catch (error) {
        log.warn('Failed to close dev reload watcher:', error.message);
      }
    }

    devReloadWatchersStarted = false;
  }

  function reloadOpenWindowsIgnoringCache() {
    const windows = [];
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      windows.push(runtime.mainWindow);
    }
    desktopPinWindows.forEach((window) => {
      if (window && !window.isDestroyed()) {
        windows.push(window);
      }
    });

    windows.forEach((window) => {
      try {
        window.webContents.reloadIgnoringCache();
      } catch (error) {
        log.warn('Failed to reload dev window:', error.message);
      }
    });
  }

  function attemptDevWindowReload(triggerLabel = 'unknown', attempt = 0) {
    if (!IS_DEV_MODE || runtime.isQuitting) return;

    if (!fs.existsSync(DEV_RENDERER_BUNDLE_PATH) && attempt < DEV_RELOAD_MAX_RETRIES) {
      devReloadTimer = setTimeout(() => {
        attemptDevWindowReload(triggerLabel, attempt + 1);
      }, DEV_RELOAD_RETRY_MS);
      return;
    }

    devReloadTimer = null;
    log.info(`Dev live reload triggered by ${triggerLabel}`);
    reloadOpenWindowsIgnoringCache();
  }

  function scheduleDevWindowReload(triggerPath = '') {
    if (!IS_DEV_MODE || runtime.isQuitting) return;
    if (devReloadTimer) {
      clearTimeout(devReloadTimer);
    }

    const triggerLabel = triggerPath ? path.relative(appRoot, triggerPath) : 'file watcher';

    devReloadTimer = setTimeout(() => {
      attemptDevWindowReload(triggerLabel);
    }, DEV_RELOAD_DEBOUNCE_MS);
  }

  function watchDevReloadTarget(targetPath, options = {}) {
    if (!IS_DEV_MODE || !targetPath || !fs.existsSync(targetPath)) return;

    try {
      const watcher = fs.watch(targetPath, options, (_eventType, fileName) => {
        const changedPath = fileName ? path.join(targetPath, String(fileName)) : targetPath;
        scheduleDevWindowReload(changedPath);
      });
      watcher.on('error', (error) => {
        log.warn(`Dev reload watcher error for ${targetPath}:`, error.message);
      });
      devReloadWatchers.push(watcher);
    } catch (error) {
      log.warn(`Unable to watch ${targetPath} for dev reload:`, error.message);
    }
  }

  function startDevLiveReloadWatchers() {
    if (!IS_DEV_MODE || devReloadWatchersStarted) return;
    devReloadWatchersStarted = true;

    watchDevReloadTarget(path.join(appRoot, 'index.html'));
    watchDevReloadTarget(path.join(appRoot, 'styles.css'));
    watchDevReloadTarget(path.join(appRoot, 'src', 'styles'), { recursive: true });
    watchDevReloadTarget(path.join(appRoot, 'dashboard-workflows.css'));
    watchDevReloadTarget(path.join(appRoot, 'dist-renderer'), { recursive: true });

    log.info('Dev live reload watchers enabled');
  }

  return { closeDevReloadWatchers, startDevLiveReloadWatchers };
}

module.exports = { createDevReloadController };
