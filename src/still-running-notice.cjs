/**
 * Says where the widget went when its window is closed or minimized: it hides instead of quitting,
 * and to someone who has not met a tray app that looks exactly like quitting.
 *
 * Windows and macOS are told once, ever: the icon is there to be found afterwards. Stock GNOME has
 * no tray without an AppIndicator extension, so there is no icon to find and it is told once every
 * run. Every other Linux desktop shows the tray icon and is told nothing.
 */

const TITLE = 'HA Desktop Widget is still running';
const BODIES = {
  win32:
    'It is in the notification area, by the clock or under the ^ arrow there. Open the app again to bring it back.',
  darwin: 'It is in the menu bar. Open the app again to bring it back.',
  gnomeWithoutTray:
    'Open it from your app launcher to bring it back. GNOME shows its tray icon only with an AppIndicator extension.',
};

/**
 * @param {object} options
 * @param {string} options.platform - process.platform.
 * @param {Function} options.Notification - Electron's Notification class.
 * @param {(key: string) => string} options.translate
 * @param {() => void} [options.onClick] - A click on the notice; it brings the widget back.
 * @param {() => boolean} [options.isTrayMissing] - Linux: no tray host answered.
 * @param {() => boolean} [options.isGnome] - Linux: the desktop is GNOME.
 * @param {{read: () => boolean, write: () => void}} [options.store] - Where "already told" is
 *   kept between runs on Windows and macOS, on this computer only.
 * @param {object} [options.log]
 */
function createStillRunningNotice({
  platform,
  Notification,
  translate,
  onClick,
  isTrayMissing = () => false,
  isGnome = () => false,
  store = null,
  log = { warn() {} },
}) {
  const toldOnceEver = platform === 'win32' || platform === 'darwin';
  let told = false;
  // Read at the first hide, not when the app starts.
  let storeRead = false;
  let remembered = false;
  // Held for as long as the app runs: a notification nothing refers to can be collected after
  // show(), and its click handler goes with it.
  const shownNotifications = [];

  function bodyForThisDesktop() {
    if (toldOnceEver) return BODIES[platform];
    if (platform === 'linux' && isTrayMissing() && isGnome()) return BODIES.gnomeWithoutTray;
    return null;
  }

  function remember() {
    if (!toldOnceEver || remembered) return;
    remembered = true;
    try {
      store?.write?.();
    } catch (error) {
      log.warn('Could not remember the still-running notice:', error?.message || error);
    }
  }

  function wasToldOnAnEarlierRun() {
    if (!toldOnceEver || storeRead) return false;
    storeRead = true;
    try {
      return store?.read?.() === true;
    } catch (error) {
      // Better told twice than a notice lost to a file that could not be read.
      log.warn(
        'Could not read whether the still-running notice was shown:',
        error?.message || error
      );
      return false;
    }
  }

  return {
    /**
     * Call when the window was just hidden by a close or a minimize.
     * @returns {boolean} Whether a notification was shown.
     */
    announce() {
      if (told) return false;
      const body = bodyForThisDesktop();
      if (!body) return false;
      if (wasToldOnAnEarlierRun()) {
        told = true;
        return false;
      }
      // Not counted as told: with notifications back on, the next hide says it.
      if (typeof Notification !== 'function' || !Notification.isSupported?.()) return false;
      told = true;
      try {
        const notification = new Notification({ title: translate(TITLE), body: translate(body) });
        notification.on('click', () => onClick?.());
        // Remembered once the system says it is on screen, not when it was asked for: a notice
        // the system refused (Windows and macOS report that) is said again at the next hide.
        notification.on('show', remember);
        notification.on('failed', (_event, error) => {
          told = false;
          log.warn('The still-running notice could not be shown:', error);
        });
        shownNotifications.push(notification);
        notification.show();
      } catch (error) {
        told = false;
        log.warn('Could not say where the hidden widget went:', error?.message || error);
        return false;
      }
      return told;
    },
  };
}

module.exports = { createStillRunningNotice };
