/** Register Settings import, export, profile sync and cloud account routes. */
const { dialog } = require('electron');
const fs = require('fs');
const {
  createSettingsFileController,
  settingsFileFailure,
} = require('../settings-file-controller.cjs');

function registerSettingsRoutes(runtime) {
  const {
    profileSyncEngine,
    windowAutoHide,
    mainT,
    sanitizeConfigForRenderer,
    ipcRoutes,
    getCloudSyncClient,
  } = runtime;

  ipcRoutes.handle('choose-profile-sync-folder', async (sender, provider, currentFolder = '') => {
    return profileSyncEngine.chooseFolder(provider, currentFolder, sender.window);
  });

  ipcRoutes.handle('copy-profile-sync-file', async (_sender, fromPath, toPath) => {
    return profileSyncEngine.copySyncFile(fromPath, toPath);
  });

  const settingsFileController = createSettingsFileController({
    fs,
    dialog,
    suspendAutoHide: () => windowAutoHide.suspend(),
    getConfig: () => runtime.config,
    translate: (key) => mainT(key),
    applySections: async (sections) => {
      await profileSyncEngine.importSections(sections);
      return { config: sanitizeConfigForRenderer(runtime.config) };
    },
  });

  ipcRoutes.handle('export-settings-file', async (sender) => {
    try {
      return { success: true, ...(await settingsFileController.exportSettings(sender.window)) };
    } catch (error) {
      return settingsFileFailure(error, 'export_failed');
    }
  });

  ipcRoutes.handle('preview-settings-import', async (sender) => {
    try {
      return {
        success: true,
        ...(await settingsFileController.previewImport(sender.window, sender.webContents.id)),
      };
    } catch (error) {
      return settingsFileFailure(error, 'import_failed');
    }
  });

  ipcRoutes.handle('apply-settings-import', async (sender, id) => {
    try {
      return {
        success: true,
        ...(await settingsFileController.applyImport(sender.webContents.id, id)),
      };
    } catch (error) {
      return settingsFileFailure(error, 'import_failed');
    }
  });

  ipcRoutes.handle('get-profile-sync-status', () => {
    return profileSyncEngine.status();
  });

  ipcRoutes.handle('run-profile-sync', async (_sender, direction = 'auto') => {
    return profileSyncEngine.syncNow(direction);
  });

  ipcRoutes.handle('get-cloud-sync-account', async () => {
    return profileSyncEngine.cloudAccount();
  });

  ipcRoutes.handle('cloud-sync-sign-in', async (_sender, provider) => {
    return profileSyncEngine.cloudSignIn(provider);
  });

  ipcRoutes.handle('cloud-sync-cancel-sign-in', () => {
    getCloudSyncClient().cancelSignIn();
    return { success: true };
  });

  ipcRoutes.handle('cloud-sync-sign-out', async () => {
    return profileSyncEngine.cloudSignOut();
  });

  ipcRoutes.handle('cloud-sync-open-billing', async () => {
    return profileSyncEngine.cloudOpenBilling();
  });

  ipcRoutes.handle('cloud-sync-delete-account', async () => {
    return profileSyncEngine.cloudDeleteAccount();
  });

  ipcRoutes.handle('cloud-sync-list-devices', async () => {
    return profileSyncEngine.cloudDevices();
  });

  ipcRoutes.handle('cloud-sync-sign-out-device', async (_sender, deviceId) => {
    return profileSyncEngine.cloudSignOutDevice(typeof deviceId === 'string' ? deviceId : '');
  });

  ipcRoutes.handle('cloud-sync-sign-out-other-devices', async () => {
    return profileSyncEngine.cloudSignOutOtherDevices();
  });

  ipcRoutes.handle('list-profile-sync-backups', async () => {
    return profileSyncEngine.listBackups();
  });

  ipcRoutes.handle('restore-profile-sync-backup', async (_sender, id) => {
    return profileSyncEngine.restoreBackup(id);
  });

  ipcRoutes.handle(
    'set-profile-sync-passphrase',
    async (_sender, passphrase, remember = false, desiredEncryptionEnabled = null) => {
      return profileSyncEngine.setPassphrase(passphrase, remember, desiredEncryptionEnabled);
    }
  );

  ipcRoutes.handle('clear-profile-sync-passphrase', async () => {
    return profileSyncEngine.clearPassphrase();
  });

  ipcRoutes.handle('resolve-profile-sync-first-enable', async (_sender, choice) => {
    return profileSyncEngine.resolveFirstEnable(choice);
  });
}

module.exports = { registerSettingsRoutes };
