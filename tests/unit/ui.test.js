const { mockElectronAPI, ui } = require('../helpers/ui-harness.js');

describe('UI Rendering - Selective Business Logic Tests (ui.js)', () => {
  describe('update UI lifecycle', () => {
    const updateStatus = require('../../src/update-status.js');
    const MARKUP = `
      <div id="update-section">
        <strong id="current-version"></strong>
        <p id="update-status" class="form-help update-status" data-state="idle">
          <span id="update-status-text"></span>
        </p>
        <button id="check-updates-btn" disabled><span id="check-updates-text"></span></button>
        <button id="install-update-btn" class="hidden"><span id="install-update-text"></span></button>
        <div id="update-progress" class="hidden" role="progressbar" aria-valuenow="0">
          <div class="progress-bar"><div id="progress-fill"></div></div>
          <span id="progress-text">0%</span>
        </div>
        <input type="checkbox" id="allow-prerelease-updates" />
        <button id="whats-new-btn" class="btn btn-link hidden"></button>
      </div>`;
    const $ = (id) => document.getElementById(id);
    const status = () => $('update-status-text').textContent;
    const flush = async () => {
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    };

    beforeEach(() => {
      updateStatus.resetUpdateStatus();
      document.body.insertAdjacentHTML('beforeend', MARKUP);
      mockElectronAPI.checkForUpdates = jest.fn().mockResolvedValue({ status: 'checking' });
      mockElectronAPI.quitAndInstall = jest.fn().mockResolvedValue({ success: true });
      mockElectronAPI.openExternal = jest.fn().mockResolvedValue({ success: true });
    });

    afterEach(() => {
      $('update-section')?.remove();
      updateStatus.resetUpdateStatus();
      require('../../src/i18n.js').setLocaleBootstrap({ activeLocale: 'en', messages: {} });
    });

    it('starts with nothing to report and a check button that can be pressed', () => {
      ui.initUpdateUI();

      expect(status()).toBe('Ready to check for updates');
      expect($('check-updates-btn').disabled).toBe(false);
      expect($('check-updates-text').textContent).toBe('Check for updates');
      expect($('install-update-btn').classList.contains('hidden')).toBe(true);
      expect($('update-progress').classList.contains('hidden')).toBe(true);
    });

    describe("the What's new link", () => {
      afterEach(() => {
        delete global.__APP_VERSION__;
      });

      it('opens the release page of the version that is running', () => {
        global.__APP_VERSION__ = '4.0.0-beta.12';
        ui.initUpdateUI();

        expect($('whats-new-btn').classList.contains('hidden')).toBe(false);
        $('whats-new-btn').click();

        expect(mockElectronAPI.openExternal).toHaveBeenCalledWith(
          'https://github.com/Robertg761/HA-Desktop-Widget/releases/tag/v4.0.0-beta.12'
        );
      });

      it('is not offered for a development build, which has no release page', () => {
        ui.initUpdateUI();

        expect($('whats-new-btn').classList.contains('hidden')).toBe(true);
      });
    });

    it('does not listen to the main process itself; the renderer feeds the state', () => {
      mockElectronAPI.onAutoUpdate = jest.fn(() => jest.fn());

      ui.initUpdateUI();
      ui.initUpdateUI();

      expect(mockElectronAPI.onAutoUpdate).not.toHaveBeenCalled();
    });

    it('shows what was heard before Settings was opened', () => {
      updateStatus.applyUpdateEvent({ status: 'downloaded', info: { version: '4.0.1' } });

      ui.initUpdateUI();

      expect(status()).toBe('Update v4.0.1 ready to install');
      expect($('install-update-btn').classList.contains('hidden')).toBe(false);
      expect($('install-update-text').textContent).toBe('Install update');
      expect($('update-status').dataset.state).toBe('downloaded');
    });

    it('keeps the outcome when Settings is opened again instead of resetting it', () => {
      ui.initUpdateUI();
      updateStatus.applyUpdateEvent({ status: 'none' });
      expect(status()).toBe('You are up to date!');

      ui.initUpdateUI();

      expect(status()).toBe('You are up to date!');
      expect($('update-status').dataset.state).toBe('up-to-date');
    });

    it('follows the state while Settings is open, and stops following the previous opening', () => {
      ui.initUpdateUI();
      ui.initUpdateUI();
      const draw = jest.spyOn(document, 'getElementById');

      updateStatus.applyUpdateEvent({ status: 'checking' });

      // One listener, not one per opening.
      expect(draw.mock.calls.filter(([id]) => id === 'update-status-text')).toHaveLength(1);
      draw.mockRestore();
      expect(status()).toBe('Checking for updates...');
      expect($('check-updates-btn').disabled).toBe(true);

      updateStatus.applyUpdateEvent({ status: 'error', error: 'Could not reach GitHub' });
      expect($('check-updates-btn').disabled).toBe(false);
    });

    it('opens the release page from a Download button that survives the window being reopened', () => {
      updateStatus.applyUpdateEvent({
        status: 'manual',
        version: '4.0.1',
        downloadUrl: 'https://example.test/releases/v4.0.1',
      });
      ui.initUpdateUI();
      ui.initUpdateUI(); // closed and opened again

      expect($('install-update-text').textContent).toBe('Download update');
      $('install-update-btn').click();

      expect(mockElectronAPI.openExternal).toHaveBeenCalledWith(
        'https://example.test/releases/v4.0.1'
      );
      expect(mockElectronAPI.quitAndInstall).not.toHaveBeenCalled();
    });

    it("labels the portable build's button for its download", () => {
      updateStatus.applyUpdateEvent({
        status: 'portable',
        version: '4.0.1',
        downloadUrl: 'https://example.test/Portable.exe',
      });
      ui.initUpdateUI();

      expect($('install-update-text').textContent).toBe('Download portable update');
    });

    it('installs a downloaded update through the main process', async () => {
      updateStatus.applyUpdateEvent({ status: 'downloaded', info: { version: '4.0.1' } });
      ui.initUpdateUI();

      $('install-update-btn').click();
      await flush();

      expect(mockElectronAPI.quitAndInstall).toHaveBeenCalledTimes(1);
      expect(mockElectronAPI.openExternal).not.toHaveBeenCalled();
    });

    it('says so, beside the button, when installing did not work', async () => {
      mockElectronAPI.quitAndInstall.mockResolvedValue({
        success: false,
        error: 'In-app updates are not supported for this package',
      });
      updateStatus.applyUpdateEvent({ status: 'downloaded', info: { version: '4.0.1' } });
      ui.initUpdateUI();

      $('install-update-btn').click();
      await flush();

      expect(status()).toBe('Error: In-app updates are not supported for this package');
      expect($('update-status').dataset.state).toBe('error');
      // The update is still downloaded, so the button stays for another try.
      expect($('install-update-btn').classList.contains('hidden')).toBe(false);
    });

    it('checks the channel the beta switch shows, saved or not', async () => {
      ui.initUpdateUI();
      $('allow-prerelease-updates').checked = true;

      $('check-updates-btn').click();
      await flush();

      expect(mockElectronAPI.checkForUpdates).toHaveBeenCalledWith({ allowPrerelease: true });

      // The check ends; the switch is turned off; the next check asks for the stable channel.
      updateStatus.applyUpdateEvent({ status: 'none' });
      $('allow-prerelease-updates').checked = false;
      $('check-updates-btn').click();
      await flush();
      expect(mockElectronAPI.checkForUpdates).toHaveBeenLastCalledWith({ allowPrerelease: false });
    });

    it("waits for the updater's events after a self-updating build says the check began", async () => {
      ui.initUpdateUI();

      $('check-updates-btn').click();
      await flush();
      expect(status()).toBe('Checking for updates...');
      expect($('check-updates-btn').disabled).toBe(true);

      updateStatus.applyUpdateEvent({ status: 'available', info: { version: '4.0.1' } });
      expect(status()).toBe('Update available: v4.0.1');
      expect($('update-progress').classList.contains('hidden')).toBe(false);
      expect($('progress-fill').style.width).toBe('0%');

      updateStatus.applyUpdateEvent({ status: 'downloading', progress: { percent: 41.6 } });
      expect(status()).toBe('Downloading update...');
      expect($('progress-fill').style.width).toBe('42%');
      expect($('progress-text').textContent).toBe('42%');
      expect($('update-progress').getAttribute('aria-valuenow')).toBe('42');
      expect($('check-updates-btn').disabled).toBe(true);
    });

    it('does not rewrite the status words while a download reports its progress', () => {
      ui.initUpdateUI();
      updateStatus.applyUpdateEvent({ status: 'available', info: { version: '4.0.1' } });
      const textNode = $('update-status-text').firstChild;

      updateStatus.applyUpdateEvent({ status: 'downloading', progress: { percent: 10 } });
      const downloadingNode = $('update-status-text').firstChild;
      updateStatus.applyUpdateEvent({ status: 'downloading', progress: { percent: 20 } });
      updateStatus.applyUpdateEvent({ status: 'downloading', progress: { percent: 30 } });

      // The words changed once, from "available" to "downloading"; the next two ticks left them.
      expect($('update-status-text').firstChild).toBe(downloadingNode);
      expect(textNode).not.toBe(downloadingNode);
      expect($('progress-text').textContent).toBe('30%');
    });

    it('takes the outcome itself from a build that does not update itself', async () => {
      mockElectronAPI.checkForUpdates.mockResolvedValue({
        status: 'manual',
        version: '4.0.1',
        downloadUrl: 'https://example.test/releases',
      });
      ui.initUpdateUI();

      $('check-updates-btn').click();
      await flush();

      expect(status()).toBe(
        'Update available: v4.0.1. This package cannot update itself; use “Download update” to get it from GitHub.'
      );
      expect($('install-update-btn').classList.contains('hidden')).toBe(false);
      expect($('check-updates-btn').disabled).toBe(false);
    });

    it('reports a check that could not be made, and lets it be tried again', async () => {
      mockElectronAPI.checkForUpdates.mockRejectedValue(new Error('boom'));
      const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
      ui.initUpdateUI();

      $('check-updates-btn').click();
      await flush();

      expect(status()).toBe('Error checking for updates');
      expect($('update-status').dataset.state).toBe('error');
      expect($('check-updates-btn').disabled).toBe(false);
      consoleError.mockRestore();
    });

    it('colours what a check found, and not the idle line', () => {
      ui.initUpdateUI();
      const toneAfter = (event) => {
        updateStatus.applyUpdateEvent(event);
        return $('update-status').dataset.state;
      };

      expect(toneAfter({ status: 'error', error: 'x' })).toBe('error');
      expect(toneAfter({ status: 'none' })).toBe('up-to-date');
      expect(toneAfter({ status: 'available', info: { version: '4.0.1' } })).toBe('available');
      expect(toneAfter({ status: 'dev' })).toBe('idle');
    });

    it('re-renders the update status and the install button in a new language', () => {
      const i18n = require('../../src/i18n.js');
      updateStatus.applyUpdateEvent({ status: 'downloaded', info: { version: '4.0.1' } });
      ui.initUpdateUI();
      expect(status()).toBe('Update v4.0.1 ready to install');

      i18n.setLocaleBootstrap({
        activeLocale: 'de',
        messages: {
          'Update v{{version}} ready to install': 'Update v{{version}} bereit zur Installation',
          'Install update': 'Update installieren',
        },
      });
      ui.relocalizeUpdateStatus();

      expect(status()).toBe('Update v4.0.1 bereit zur Installation');
      expect($('install-update-text').textContent).toBe('Update installieren');
    });
  });

  describe('Home Assistant feature helpers', () => {
    it('counts only needs_action todo items as active', () => {
      expect(
        ui.getTodoActiveCount([
          { uid: '1', summary: 'Milk', status: 'needs_action' },
          { uid: '2', summary: 'Done', status: 'completed' },
          { uid: '3', summary: 'Call', status: 'needs_action' },
        ])
      ).toBe(2);
      expect(ui.getTodoActiveCount(null)).toBe(0);
    });
  });

  describe('Module exports', () => {
    it('should export all public API functions', () => {
      expect(typeof ui.renderActiveTab).toBe('function');
      expect(typeof ui.updateEntityInUI).toBe('function');
      expect(typeof ui.updateWeatherFromHA).toBe('function');
      expect(typeof ui.populateWeatherEntitiesList).toBe('function');
      expect(typeof ui.selectWeatherEntity).toBe('function');
      expect(typeof ui.initUpdateUI).toBe('function');
      expect(typeof ui.updateTimeDisplay).toBe('function');
      expect(typeof ui.updateTimerDisplays).toBe('function');
      expect(typeof ui.toggleReorganizeMode).toBe('function');
      expect(typeof ui.populateQuickControlsList).toBe('function');
      expect(typeof ui.executeHotkeyAction).toBe('function');
      expect(typeof ui.updateMediaTile).toBe('function');
      expect(typeof ui.updateMediaSeekBar).toBe('function');
      expect(typeof ui.callMediaTileService).toBe('function');
      expect(typeof ui.updateWeatherEffects).toBe('function');
    });

    it("no longer offers a clock interval of its own; the renderer's tick is the only one", () => {
      expect(ui.startTimeTicker).toBeUndefined();
      expect(ui.stopTimeTicker).toBeUndefined();
    });

    it('draws a clock card that appears without starting an interval', () => {
      jest.useFakeTimers();
      try {
        document.body.insertAdjacentHTML(
          'beforeend',
          '<div id="time-probe"><div id="current-time"></div><div id="current-date"></div></div>'
        );
        const before = jest.getTimerCount();

        ui.updateTimeDisplay();

        expect(document.getElementById('current-time').textContent).not.toBe('');
        expect(jest.getTimerCount()).toBe(before);
      } finally {
        document.getElementById('time-probe')?.remove();
        jest.useRealTimers();
      }
    });
  });

  describe('calendar event descriptions', () => {
    it('shows HTML descriptions as plain text, keeping their line breaks', () => {
      expect(
        ui.getCalendarDescriptionText(
          '<p>Montreal Canadiens 2026-27 regular-season game. Away game.</p>'
        )
      ).toBe('Montreal Canadiens 2026-27 regular-season game. Away game.');
      expect(
        ui.getCalendarDescriptionText(
          '<p>Bring&nbsp;snacks &amp; drinks</p><p>Line one<br>Line two</p><ul><li>First</li><li>Second</li></ul>'
        )
      ).toBe('Bring snacks & drinks\nLine one\nLine two\nFirst\nSecond');
      expect(
        ui.getCalendarDescriptionText('<a href="https://example.com/meet">Join the meeting</a>')
      ).toBe('Join the meeting');
    });

    it('leaves plain descriptions alone and never runs what an HTML one carries', () => {
      expect(ui.getCalendarDescriptionText('  Just text, 3 < 4\nSecond line ')).toBe(
        'Just text, 3 < 4\nSecond line'
      );
      expect(ui.getCalendarDescriptionText(undefined)).toBe('');
      window.__calendarDescriptionRan = false;
      expect(
        ui.getCalendarDescriptionText(
          '<p>Safe</p><img src=x onerror="window.__calendarDescriptionRan = true"><script>window.__calendarDescriptionRan = true</script>'
        )
      ).toBe('Safe');
      expect(window.__calendarDescriptionRan).toBe(false);
    });
  });
});
