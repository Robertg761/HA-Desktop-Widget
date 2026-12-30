/** Handle application information, logs, external links, donations and clipboard requests. */
const { app, BrowserWindow, shell, net, clipboard } = require('electron');
const fs = require('fs');
const os = require('os');
const log = require('electron-log');
const { revealFile } = require('../reveal-file.cjs');
const { createCardDonationFlow } = require('../card-donation.cjs');
const { getAppIconPath } = require('../platform.cjs');

function registerDiagnostics(runtime) {
  const { windowAutoHide, mainT, mainLocale, ipcRoutes, showMainWindowFromTray, appRoot } = runtime;

  let cardDonationFlow = null;

  ipcRoutes.handle('get-app-version', () => {
    return app.getVersion();
  });

  // For the diagnostics report: the system and its version, never the computer or user name.
  function describeOperatingSystem() {
    const info = { platform: os.platform(), release: os.release() };
    // The kernel release alone ("darwin 25.0.0", "win32 10.0.26100") does not say which product
    // version a person is running, which is what a support report needs.
    if (info.platform === 'darwin') {
      const version =
        typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : '';
      if (version) info.distro = `macOS ${version}`.slice(0, 128);
    } else if (info.platform === 'win32') {
      // Windows 11 still reports 10.0; its builds start at 22000.
      const build = Number(String(info.release).split('.')[2]);
      if (Number.isFinite(build)) info.distro = build >= 22000 ? 'Windows 11' : 'Windows 10';
    } else if (info.platform === 'linux') {
      try {
        const prettyName = /^PRETTY_NAME=(.*)$/m
          .exec(fs.readFileSync('/etc/os-release', 'utf8'))?.[1]
          ?.trim()
          .replace(/^(["'])(.*)\1$/, '$2');
        if (prettyName) info.distro = prettyName.slice(0, 128);
      } catch {
        // Not every distribution ships /etc/os-release; the kernel release still identifies it.
      }
    }
    return info;
  }

  ipcRoutes.handle('get-os-info', () => {
    return describeOperatingSystem();
  });

  // Log file viewer functionality
  ipcRoutes.handle('open-logs', async () => {
    try {
      let logFilePath = null;
      try {
        if (
          log?.transports?.file?.resolvePath &&
          typeof log.transports.file.resolvePath === 'function'
        ) {
          logFilePath = log.transports.file.resolvePath();
        }
      } catch (error) {
        log.debug('Could not resolve log file path via resolvePath:', error.message);
      }

      if (!logFilePath) {
        try {
          const fileInfo = log?.transports?.file?.getFile && log.transports.file.getFile();
          if (fileInfo && fileInfo.path) {
            logFilePath = fileInfo.path;
          }
        } catch (error) {
          log.debug('Could not get log file info via getFile:', error.message);
        }
      }

      if (!logFilePath) {
        throw new Error('Could not resolve log file path from electron-log');
      }

      log.info(`Opening log file at: ${logFilePath}`);
      // The path comes back either way, so the renderer can offer it when no file manager opened.
      return await revealFile(shell, logFilePath);
    } catch (error) {
      log.error('Failed to open log file:', error);
      return { success: false, error: error?.message || String(error) };
    }
  });

  ipcRoutes.handle('open-external', async (_sender, url) => {
    try {
      if (!url || typeof url !== 'string') {
        return { success: false, error: 'Invalid URL' };
      }
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { success: false, error: 'Only http/https URLs are allowed' };
      }
      await shell.openExternal(parsed.toString());
      return { success: true };
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });

  function getCardDonationFlow() {
    if (!cardDonationFlow) {
      cardDonationFlow = createCardDonationFlow({
        BrowserWindow,
        fetchImpl: (url, init) => net.fetch(url, init),
        openExternal: (url) => shell.openExternal(url),
        log,
      });
    }
    return cardDonationFlow;
  }

  // Card donations for people without a GitHub account: Stripe's checkout opens in a window of the
  // app's own (see src/card-donation.cjs) and this resolves once it is paid, cancelled or closed.
  ipcRoutes.handle('start-card-donation', async (_sender, request) => {
    const flow = getCardDonationFlow();
    if (flow.isBusy()) {
      flow.focus();
      return { status: 'already-open' };
    }
    // The checkout window takes focus from the widget, which would otherwise hide with "hide when
    // focus is lost" on and take the dialog waiting for the result with it.
    const resumeAutoHide = windowAutoHide.suspend();
    try {
      return await flow.start({
        amount: request?.amount,
        locale: mainLocale(),
        windowOptions: {
          title: mainT('Donate to HA Desktop Widget'),
          icon: getAppIconPath(appRoot),
          // Above the widget when the widget stays above everything else.
          alwaysOnTop: !!runtime.mainWindow?.isAlwaysOnTop?.(),
        },
      });
    } finally {
      // As after Home Assistant sign-in: raise first, since resuming rechecks the blur.
      try {
        showMainWindowFromTray();
      } catch (error) {
        log.warn('Failed to raise the widget after card checkout:', error.message);
      } finally {
        resumeAutoHide();
      }
    }
  });

  // Never expose arbitrary clipboard contents to the renderer.
  ipcRoutes.handle('read-theme-code', async () => {
    const { decodeThemeCode } = require('../theme-code.cjs');
    return decodeThemeCode(await clipboard.readText());
  });

  // The renderer's own clipboard permission stays denied (see session-permissions.cjs); copy
  // buttons go through this narrow, main-window-only channel instead.
  const MAX_CLIPBOARD_TEXT_LENGTH = 256 * 1024;

  ipcRoutes.handle('write-clipboard-text', async (_sender, text) => {
    if (typeof text !== 'string' || text.length > MAX_CLIPBOARD_TEXT_LENGTH) {
      return { success: false, error: 'Invalid clipboard text' };
    }
    try {
      // A promise since Electron 44, which rejects when the write fails.
      await clipboard.writeText(text);
      return { success: true };
    } catch (error) {
      return { success: false, error: error?.message || String(error) };
    }
  });

  ipcRoutes.handle('debug-log', (_sender, payload) => {
    try {
      // Renderer text goes on one line of its own, so it cannot forge other log entries.
      const singleLine = (value, maxLength) =>
        String(value)
          // eslint-disable-next-line no-control-regex
          .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
          .slice(0, maxLength);
      if (typeof payload === 'string') {
        log.info(`[RendererDebug] ${singleLine(payload, 6000)}`);
        return { success: true };
      }

      if (payload && typeof payload === 'object') {
        const scope = singleLine(payload.scope || 'renderer', 64);
        const eventName = singleLine(payload.event || 'log', 128);
        const details =
          payload.details && typeof payload.details === 'object' ? payload.details : {};
        let serializedDetails = '';

        try {
          serializedDetails = JSON.stringify(details);
        } catch (error) {
          serializedDetails = `{"serializationError":"${error.message}"}`;
        }

        const maxLength = 6000;
        const safeDetails =
          serializedDetails.length > maxLength
            ? `${serializedDetails.slice(0, maxLength)}...[truncated]`
            : serializedDetails;

        log.info(`[RendererDebug][${scope}] ${eventName} ${safeDetails}`);
        return { success: true };
      }

      log.info(`[RendererDebug] ${singleLine(payload, 6000)}`);
      return { success: true };
    } catch (error) {
      log.error('Failed to persist renderer debug log:', error);
      return { success: false, error: error?.message || String(error) };
    }
  });
}

module.exports = { registerDiagnostics };
