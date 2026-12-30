/** Schedule release checks, verify downloads and announce installed updates. */
const { app, net, powerMonitor, Notification: ElectronNotification } = require('electron');
const path = require('path');
const fs = require('fs');
const log = require('electron-log');
const pkg = require('../../package.json');
const { fetchChecked } = require('../net-fetch.cjs');
const { supportsAutoUpdater } = require('../platform.cjs');
const {
  UpdateCheckScheduler,
  createUpdateAnnouncer,
  summarizeUpdateCheck,
} = require('../update-flow.cjs');
const { verifyDownloadedUpdate, hashFile: hashUpdateFile } = require('../update-signature.cjs');
const { createReleaseChecker } = require('../release-check.cjs');

function createUpdatesController(runtime) {
  const {
    userDataPath,
    APP_DISPLAY_NAME,
    getAutoUpdater,
    mainT,
    isPortableBuild,
    ensureUpdateConfigDefaults,
    showMainWindowFromTray,
    ipcRoutes,
  } = runtime;

  // Updates IPC
  ipcRoutes.handle('check-for-updates', async (_sender, options) => {
    // The window asks about the channel as its switch shows it, which Save may not have stored yet.
    const allowPrerelease =
      typeof options?.allowPrerelease === 'boolean' ? options.allowPrerelease : undefined;
    return checkForUpdatesForCurrentPackage({ allowPrerelease });
  });

  /**
   * Checks for an update the way this package can be updated.
   *
   * Every answer is plain data, because it crosses to the window: a self-updating build answers that
   * the check began ({ status: 'checking' }) and reports what it found through the updater's events;
   * the others answer with the outcome ('none', 'manual', 'portable' or 'error'). A build that is not
   * packaged says 'dev'.
   *
   * @param {{allowPrerelease?: boolean}} [options] - The release channel to look in; the saved
   *   setting when absent.
   */
  async function checkForUpdatesForCurrentPackage({ allowPrerelease } = {}) {
    if (!app.isPackaged) return { status: 'dev' };
    if (isPortableBuild()) {
      return checkPortableUpdate({ allowPrerelease });
    }
    if (!supportsAutoUpdater(process.platform, process.env)) {
      return checkManualReleaseUpdate({ allowPrerelease });
    }
    try {
      const autoUpdater = getAutoUpdater();
      configureAutoUpdaterChannel(autoUpdater, allowPrerelease);
      notifyWhenUpdateConfirmed = false;
      // Someone is waiting for this one, even when a scheduled check was already running and the
      // updater hands this call that same check: its events are theirs to see.
      manualUpdateCheckRunning = true;
      backgroundUpdateCheckRunning = false;
      const result = await autoUpdater.checkForUpdates();
      // The updater answers null when it is switched off for this installation, and then sends no
      // events either; "checking" would be a promise nothing keeps.
      if (!result) {
        return {
          status: 'error',
          error: mainT(
            'Update information is not available for this version yet. Try again later.'
          ),
        };
      }
      return summarizeUpdateCheck(result);
    } catch (e) {
      return { status: 'error', error: describeUpdateError(e) };
    } finally {
      manualUpdateCheckRunning = false;
    }
  }

  // The updater reports a check the app started on its own schedule exactly as it reports one a
  // person asked for. Nobody is waiting for the first, so its "checking", "error" and "none" are
  // marked `background` and the window leaves them out of the Updates row; otherwise a laptop that
  // woke without a network would show "Could not reach GitHub" there until someone next looked, and
  // every six-hourly check would put "You are up to date!" there and announce it to a screen reader.
  let backgroundUpdateCheckRunning = false;
  let manualUpdateCheckRunning = false;

  function sendAutoUpdateToWindow(payload) {
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      runtime.mainWindow.webContents.send('auto-update', payload);
    }
  }

  // The updater events that only mean something to a person who asked for the check.
  function sendUpdaterCheckEvent(payload) {
    sendAutoUpdateToWindow(
      backgroundUpdateCheckRunning ? { ...payload, background: true } : payload
    );
  }

  // "Check for Updates" in the tray: the window comes up on the Updates row, which says that a check
  // is running and then what it found. A tray item that answered nowhere read as a dead menu entry.
  async function runTrayUpdateCheck() {
    showMainWindowFromTray();
    sendAutoUpdateToWindow({ status: 'checking', reveal: true });
    try {
      const result = await checkForUpdatesForCurrentPackage();
      // A self-updating build sends its own final event (available, none or error) before the check
      // resolves; saying "checking" again here would overwrite it.
      if (result.status !== 'checking') sendAutoUpdateToWindow(result);
    } catch (error) {
      sendAutoUpdateToWindow({ status: 'error', error: describeUpdateError(error) });
    }
  }

  function getUpdatesConfig() {
    ensureUpdateConfigDefaults(runtime.config);
    return runtime.config.updates;
  }

  // The channel to look in: the one asked for, or the saved setting.
  function resolveAllowPrerelease(allowPrerelease) {
    return typeof allowPrerelease === 'boolean'
      ? allowPrerelease
      : !!getUpdatesConfig().allowPrerelease;
  }

  function configureAutoUpdaterChannel(autoUpdater = getAutoUpdater(), allowPrerelease) {
    autoUpdater.allowPrerelease = resolveAllowPrerelease(allowPrerelease);
    return autoUpdater;
  }

  // Finding a newer release for builds that cannot update themselves lives in src/release-check.cjs.
  const releaseChecker = createReleaseChecker({
    fetchJson: async (url) => {
      const response = await fetchChecked((target, init) => net.fetch(target, init), url, {
        timeoutMs: 10000,
        headers: {
          'User-Agent': 'HA-Desktop-Widget',
          Accept: 'application/vnd.github+json',
        },
        errorPrefix: 'GitHub release request failed',
      });
      return response.json();
    },
    getCurrentVersion: () => app.getVersion(),
    resolveAllowPrerelease,
    t: (key, vars) => mainT(key, vars),
    log,
    homepage: pkg.homepage,
    getArch: () => process.arch,
  });

  function describeUpdateError(error) {
    return releaseChecker.describeUpdateError(error);
  }

  function checkManualReleaseUpdate(options) {
    return releaseChecker.checkManualReleaseUpdate(options);
  }

  function checkPortableUpdate(options) {
    return releaseChecker.checkPortableUpdate(options);
  }

  // Tells the person, once per version, about a release this package cannot install itself.
  const updateAnnouncementFile = () => path.join(userDataPath, 'update-announcement.json');

  const updateAnnouncer = createUpdateAnnouncer({
    Notification: ElectronNotification,
    translate: (key, vars) => mainT(key, vars),
    log,
    // Kept on this computer only, beside the config: another computer has its own notice to show.
    store: {
      // No file yet is the normal first run, not something to warn about.
      read: () =>
        fs.existsSync(updateAnnouncementFile())
          ? JSON.parse(fs.readFileSync(updateAnnouncementFile(), 'utf8'))?.version || null
          : null,
      write: (version) =>
        fs.writeFileSync(updateAnnouncementFile(), JSON.stringify({ version }), { mode: 0o600 }),
    },
    // The notification says to open Settings > Advanced; clicking it does.
    onClick: () => {
      showMainWindowFromTray();
      sendAutoUpdateToWindow({ ...getLastManualUpdateResult(), reveal: true });
    },
  });

  let lastManualUpdateResult = null;

  function getLastManualUpdateResult() {
    return lastManualUpdateResult || { status: 'checking' };
  }

  /**
   * One check made on the app's own schedule. It never reports "up to date" or a failure to the
   * window, since nobody asked: a build that updates itself gets the updater's events and its
   * download notification, any other build is told of a newer release by a notification.
   */
  async function runScheduledUpdateCheck() {
    if (!app.isPackaged || runtime.isQuitting) return;
    const selfUpdating = !isPortableBuild() && supportsAutoUpdater(process.platform, process.env);
    if (selfUpdating) {
      // The update that is already downloaded installs on exit; checking again would only fetch it
      // a second time and announce it a second time.
      if (runtime.autoUpdateDownloaded) return;
      // Someone has pressed Check and is watching for the answer; theirs is the check.
      if (manualUpdateCheckRunning) return;
      const autoUpdater = getAutoUpdater();
      configureAutoUpdaterChannel(autoUpdater);
      backgroundUpdateCheckRunning = true;
      try {
        // Not checkForUpdatesAndNotify: its notification would promise an install before the
        // download is verified. confirmDownloadedUpdate shows it once that has passed.
        notifyWhenUpdateConfirmed = true;
        await autoUpdater.checkForUpdates();
      } finally {
        backgroundUpdateCheckRunning = false;
      }
      return;
    }
    const result = isPortableBuild()
      ? await checkPortableUpdate()
      : await checkManualReleaseUpdate();
    if (result.status !== 'manual' && result.status !== 'portable') return;
    lastManualUpdateResult = result;
    sendAutoUpdateToWindow(result);
    updateAnnouncer.announce(result);
  }

  let updateCheckScheduler = null;

  // Set by a scheduled check: the person did not ask for it, so a verified download is announced.
  let notifyWhenUpdateConfirmed = false;

  // The last download that passed the check: { version, filePath, hash }. A later check hands the
  // same cached file over again, and it needs no second trip to GitHub while its bytes are unchanged.
  let confirmedUpdateDownload = null;

  async function isConfirmedUpdateDownload(version, filePath) {
    const confirmed = confirmedUpdateDownload;
    if (!confirmed || confirmed.version !== version || confirmed.filePath !== filePath)
      return false;
    try {
      return (await hashUpdateFile(filePath)) === confirmed.hash;
    } catch {
      return false;
    }
  }

  // The installers are not code-signed, so a download counts as an update only once its hash is
  // in the checksum list this project signed for that release (src/update-signature.cjs).
  async function confirmDownloadedUpdate(autoUpdater, info) {
    runtime.autoUpdateDownloaded = false;
    autoUpdater.autoInstallOnAppQuit = false;
    const version = info?.version;
    const filePath = info?.downloadedFile;
    // The download finishes after a scheduled check has returned, so backgroundUpdateCheckRunning
    // alone no longer says that nobody asked for it.
    const background = backgroundUpdateCheckRunning || notifyWhenUpdateConfirmed;
    if (await isConfirmedUpdateDownload(version, filePath)) {
      log.info(`Update ${version} is the download already verified`);
    } else {
      confirmedUpdateDownload = null;
      try {
        const hash = await verifyDownloadedUpdate({
          filePath,
          version,
          fetchImpl: (url, init) => net.fetch(url, init),
        });
        if (typeof hash === 'string') confirmedUpdateDownload = { version, filePath, hash };
      } catch (error) {
        log.error(`Update ${version} was not verified and will not be installed:`, error?.message);
        const unavailable = error?.kind === 'unavailable';
        // A download that failed the check is not offered again from the updater's cache. One whose
        // signed list could not be fetched is kept: the next check verifies it again.
        if (!unavailable && typeof filePath === 'string' && filePath) {
          await fs.promises.rm(filePath, { force: true }).catch(() => {});
        }
        // A list that could not be fetched on a check nobody asked for, often a laptop that lost
        // its network, stays out of the Updates row like the check's other network errors. A
        // download that failed the check is always shown.
        sendAutoUpdateToWindow({
          status: 'error',
          error: mainT('The update could not be verified and was not installed.'),
          ...(background && unavailable ? { background: true } : {}),
        });
        return false;
      }
      log.info(`Update ${version} matches its signed release checksums`);
    }
    runtime.autoUpdateDownloaded = true;
    autoUpdater.autoInstallOnAppQuit = true;
    // electron-updater only arms install-on-quit when a download finishes, and it was off then.
    try {
      autoUpdater.addQuitHandler?.();
    } catch (error) {
      // The Install button still works; only install-on-quit is lost.
      log.warn('Could not arm install-on-quit for the update:', error?.message || error);
    }
    sendAutoUpdateToWindow({ status: 'downloaded', info: { version } });
    if (notifyWhenUpdateConfirmed) {
      notifyWhenUpdateConfirmed = false;
      try {
        if (ElectronNotification.isSupported()) {
          new ElectronNotification({
            title: mainT('A new update is ready to install'),
            body: mainT(
              '{{appName}} version {{version}} has been downloaded and will be automatically installed on exit',
              { appName: APP_DISPLAY_NAME, version }
            ),
          }).show();
        }
      } catch (error) {
        log.warn('Could not show the update notification:', error?.message || error);
      }
    }
    return true;
  }

  // App event handlers
  function setupAutoUpdates() {
    if (!app.isPackaged) return;
    const selfUpdating = !isPortableBuild() && supportsAutoUpdater(process.platform, process.env);
    if (selfUpdating) {
      try {
        const autoUpdater = getAutoUpdater();
        autoUpdater.logger = log;
        autoUpdater.logger.transports.file.level = 'info';
        autoUpdater.autoDownload = true;
        // Nothing is installed, on quit or on request, until confirmDownloadedUpdate has checked
        // the download against the release's signed checksum list.
        autoUpdater.autoInstallOnAppQuit = false;
        configureAutoUpdaterChannel(autoUpdater);

        autoUpdater.on('checking-for-update', () => {
          runtime.autoUpdateDownloaded = false;
          sendUpdaterCheckEvent({ status: 'checking' });
        });
        autoUpdater.on('update-available', (info) => {
          runtime.autoUpdateDownloaded = false;
          sendAutoUpdateToWindow({ status: 'available', info: { version: info?.version } });
        });
        autoUpdater.on('update-not-available', () => {
          runtime.autoUpdateDownloaded = false;
          sendUpdaterCheckEvent({ status: 'none' });
        });
        autoUpdater.on('download-progress', (progress) => {
          sendAutoUpdateToWindow({
            status: 'downloading',
            progress: { percent: progress?.percent },
          });
        });
        autoUpdater.on('update-downloaded', (info) => {
          void confirmDownloadedUpdate(autoUpdater, info);
        });
        autoUpdater.on('error', (err) => {
          runtime.autoUpdateDownloaded = false;
          sendUpdaterCheckEvent({ status: 'error', error: describeUpdateError(err) });
        });
      } catch (error) {
        log.error('Auto-update setup failed:', error);
        return;
      }
    } else if (isPortableBuild()) {
      log.info('Portable build detected; it is checked for new releases but cannot update itself.');
    } else {
      log.info(`${process.platform} package does not support in-app auto-updates.`);
    }

    updateCheckScheduler = new UpdateCheckScheduler({
      check: runScheduledUpdateCheck,
      logger: log,
    });
    // Keep the first packaged-launch window responsive before doing network/update work: the first
    // check waits, then repeats, and a machine waking from suspend checks if one is due.
    updateCheckScheduler.start();
    try {
      powerMonitor.on('resume', () => void updateCheckScheduler?.handleResume());
    } catch (error) {
      log.warn('Could not subscribe to power resume for update checks:', error?.message || error);
    }
  }

  return {
    getUpdatesConfig,
    configureAutoUpdaterChannel,
    runTrayUpdateCheck,
    setupAutoUpdates,
  };
}

module.exports = { createUpdatesController };
