/** Write, redact and locate restorable configuration backups. */
const path = require('path');
const fs = require('fs');
const log = require('electron-log');
const { CONFIG_FILE_NAME } = require('../main-config-store.cjs');

function createConfigBackupsController(runtime) {
  const { serverDirectory, HOME_ASSISTANT_TOKEN_PLACEHOLDER, isPlainObject } = runtime;

  function getSafeConfigBackupLabel(reason) {
    const label = typeof reason === 'string' && reason.trim() ? reason.trim() : 'backup';
    return (
      label
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48) || 'backup'
    );
  }

  // Backup configuration before migration or first write in a process.
  function backupConfig(reason = 'migration') {
    const userDataDir = serverDirectory;
    const configPath = path.join(userDataDir, CONFIG_FILE_NAME);
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupLabel = getSafeConfigBackupLabel(reason);
    const backupPath = path.join(userDataDir, 'config.backup.json');
    const timestampedBackupPath = path.join(userDataDir, `config.${backupLabel}.${timestamp}.json`);
    try {
      if (fs.existsSync(configPath)) {
        // A config from before token encryption holds the token in plaintext. The
        // backup outlives the migration, so it never carries that token.
        const configContent = redactPlaintextTokenFromConfigText(
          fs.readFileSync(configPath, 'utf8')
        );
        writePrivateConfigBackup(timestampedBackupPath, configContent);
        writePrivateConfigBackup(backupPath, configContent);
        log.info('Config backup created at', timestampedBackupPath);
        scrubPlaintextTokensFromConfigBackups(userDataDir);
        return true;
      }
    } catch (error) {
      log.warn('Failed to create config backup:', error);
    }
    return false;
  }

  function ensureConfigBackupBeforeFirstWrite(reason = 'pre-save') {
    if (runtime.configBackupSettledThisRun) return;
    runtime.configBackupSettledThisRun = backupConfig(reason);
  }

  // Returns the config text with a plaintext Home Assistant token blanked. Text
  // that is not a config object, or holds no plaintext token, comes back as is.
  function redactPlaintextTokenFromConfigText(content) {
    if (typeof content !== 'string' || !content.includes('"token"')) return content;
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      return content;
    }
    const homeAssistant = parsed?.homeAssistant;
    if (
      !homeAssistant ||
      typeof homeAssistant !== 'object' ||
      typeof homeAssistant.token !== 'string' ||
      !homeAssistant.token ||
      homeAssistant.token === HOME_ASSISTANT_TOKEN_PLACEHOLDER ||
      homeAssistant.tokenEncrypted === true
    ) {
      return content;
    }
    homeAssistant.token = '';
    return JSON.stringify(parsed, null, 2);
  }

  function writePrivateConfigBackup(filePath, content) {
    fs.writeFileSync(filePath, content, { mode: 0o600 });
    // The mode option only applies to a file this call creates.
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Windows and some network filesystems have no POSIX modes.
    }
  }

  // Backups written by earlier versions kept the plaintext token and default
  // permissions. Runs once per process, after the first backup of the run.
  let configBackupsScrubbedThisRun = false;

  function scrubPlaintextTokensFromConfigBackups(userDataDir) {
    if (configBackupsScrubbedThisRun) return;
    configBackupsScrubbedThisRun = true;
    for (const { name, filePath } of listConfigBackupFiles(userDataDir)) {
      try {
        const content = fs.readFileSync(filePath, 'utf8');
        const redacted = redactPlaintextTokenFromConfigText(content);
        if (redacted !== content) {
          writePrivateConfigBackup(filePath, redacted);
          log.info('Removed a plaintext token from an old config backup:', name);
        } else {
          fs.chmodSync(filePath, 0o600);
        }
      } catch (error) {
        log.warn('Could not check an old config backup:', name, error?.message || error);
      }
    }
  }

  /**
   * The config.*.json files beside config.json: config.backup.json, the timestamped backups
   * (config.pre-save.*, config.migration.*) and damaged files moved aside (config.corrupt.*). Only
   * regular files; a link or folder with such a name is left alone.
   *
   * @param {string} userDataDir
   * @returns {{name: string, filePath: string, modified: number}[]} Empty when the folder cannot be
   *   read.
   */
  function listConfigBackupFiles(userDataDir) {
    let names;
    try {
      names = fs.readdirSync(userDataDir);
    } catch {
      return [];
    }
    const files = [];
    for (const name of names) {
      if (name === CONFIG_FILE_NAME || !/^config\..+\.json$/.test(name)) continue;
      const filePath = path.join(userDataDir, name);
      try {
        const stat = fs.lstatSync(filePath);
        if (stat.isFile()) files.push({ name, filePath, modified: stat.mtimeMs });
      } catch {
        // Gone or unreadable: nothing to list.
      }
    }
    return files;
  }

  /**
   * The config to start from when config.json is damaged: config.backup.json, else the newest
   * timestamped backup (config.pre-save.*, config.migration.*), whichever parses first. A backup is
   * the user's last good config, so restoring it beats starting over from the first-run wizard.
   * Damaged files moved aside (config.corrupt.*) are not backups.
   *
   * @param {string} userDataDir
   * @returns {{path: string, config: Object}|null} null when none parses.
   */
  function findRestorableConfigBackup(userDataDir) {
    const candidates = listConfigBackupFiles(userDataDir).filter(
      ({ name }) => !name.startsWith('config.corrupt.')
    );
    candidates.sort((a, b) => {
      if (a.name === 'config.backup.json') return -1;
      if (b.name === 'config.backup.json') return 1;
      return b.modified - a.modified;
    });
    for (const { filePath } of candidates) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (isPlainObject(parsed)) return { path: filePath, config: parsed };
      } catch (error) {
        log.warn('Config backup could not be used:', filePath, error?.message || error);
      }
    }
    return null;
  }

  return { backupConfig, ensureConfigBackupBeforeFirstWrite, findRestorableConfigBackup };
}

module.exports = { createConfigBackupsController };
