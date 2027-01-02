const path = require('path');
const profileSyncCore = require('../../profile-sync-core.js');

const PROFILE_SYNC_BACKUP_DIR_NAME = 'profile-sync-backups';
const PROFILE_SYNC_BACKUP_KEEP = 5;
// Backups holding edits a run threw away (the losing side of a conflict, a stale copy of the
// file) are kept longer: the newest 20, and any younger than 30 days up to 100 in all. A lost
// edit may only be noticed weeks later, long after routine pulls would have pruned it.
const PROFILE_SYNC_DISCARD_BACKUP_KEEP = 20;
const PROFILE_SYNC_DISCARD_BACKUP_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const PROFILE_SYNC_DISCARD_BACKUP_LIMIT = 100;

// Why a backup was taken. Syncing replaces settings routinely, many times a day with
// several computers; an import or a restore is the person's own undo. The two are kept
// in separate groups, so a busy stretch of syncing cannot push out the one backup
// someone is counting on. A sync backup that holds edits the run discarded (`discarded`
// names their sections) goes in a third group, kept longer still.
const PROFILE_SYNC_MANUAL_BACKUP_REASONS = new Set(['import', 'restore']);

const PROFILE_SYNC_BACKUP_FILE_PATTERN = /^(local|remote)-profile-(\d+)\.json$/;

function createProfileSyncBackups({
  isPlainObject,
  configStore,
  fs,
  app,
  mainT,
  mainTError,
  log,
  Date,
  describeSyncFileSystemError,
  applyLocalProfileSections,
}) {
  async function writeProfileSyncBackup(
    prefix,
    contents,
    reason = 'pull',
    { discarded = [] } = {}
  ) {
    const backupDir = path.join(app.getPath('userData'), PROFILE_SYNC_BACKUP_DIR_NAME);
    await fs.promises.mkdir(backupDir, { recursive: true });
    await fs.promises.writeFile(
      path.join(backupDir, `${prefix}-${Date.now()}.json`),
      JSON.stringify(
        {
          backedUpAt: new Date().toISOString(),
          reason,
          ...(discarded.length > 0 ? { discarded } : {}),
          ...contents,
        },
        null,
        2
      ),
      'utf8'
    );

    await pruneProfileSyncBackups(
      backupDir,
      new RegExp(`^${prefix}-\\d+\\.json$`),
      async (name) => {
        try {
          const saved = JSON.parse(await fs.promises.readFile(path.join(backupDir, name), 'utf8'));
          if (PROFILE_SYNC_MANUAL_BACKUP_REASONS.has(saved?.reason)) return 'manual';
          return Array.isArray(saved?.discarded) && saved.discarded.length > 0
            ? 'discarded'
            : 'routine';
        } catch {
          return 'routine';
        }
      }
    );
  }

  /** Whether pruning should delete the oldest of a group's backups (oldest first in `names`). */
  function shouldPruneOldestProfileSyncBackup(group, names) {
    if (group !== 'discarded') return names.length > PROFILE_SYNC_BACKUP_KEEP;
    if (names.length > PROFILE_SYNC_DISCARD_BACKUP_LIMIT) return true;
    const takenAt = Number(names[0].match(/-(\d+)\.[a-z]+$/)?.[1]);
    return (
      names.length > PROFILE_SYNC_DISCARD_BACKUP_KEEP &&
      Date.now() - takenAt > PROFILE_SYNC_DISCARD_BACKUP_MAX_AGE_MS
    );
  }

  /**
   * Deletes the oldest of the backups matching the pattern beyond the number kept, for
   * each group `groupOf` puts them in.
   */
  async function pruneProfileSyncBackups(backupDir, pattern, groupOf = async () => '') {
    try {
      const entries = (await fs.promises.readdir(backupDir))
        .filter((name) => pattern.test(name))
        .sort();
      // No group can hold more than all of them, so there is nothing to sort into groups.
      if (entries.length <= PROFILE_SYNC_BACKUP_KEEP) return;
      const groups = new Map();
      for (const name of entries) {
        const group = await groupOf(name);
        groups.set(group, [...(groups.get(group) || []), name]);
      }
      for (const [group, names] of groups) {
        while (shouldPruneOldestProfileSyncBackup(group, names)) {
          await fs.promises.unlink(path.join(backupDir, names.shift()));
        }
      }
    } catch (error) {
      log.warn('Created a profile sync backup, but failed to prune older backups:', error.message);
    }
  }

  /**
   * Keeps a copy of a whole sync file before something replaces it. These are for the
   * user to open, not for restore: the file has no settings in it to apply. Fails the
   * operation when the copy cannot be made.
   */
  async function keepSyncFileCopy(prefix, extension, writeCopy) {
    const backupDir = path.join(app.getPath('userData'), PROFILE_SYNC_BACKUP_DIR_NAME);
    try {
      await fs.promises.mkdir(backupDir, { recursive: true });
      await writeCopy(path.join(backupDir, `${prefix}-${Date.now()}.${extension}`));
    } catch (error) {
      log.warn('Failed to keep a copy of the sync file before replacing it:', error.message);
      throw new Error(
        mainT('The sync file was not updated because its backup failed: {{error}}', {
          error: describeSyncFileSystemError(error) || mainTError(error),
        }),
        { cause: error }
      );
    }
    await pruneProfileSyncBackups(backupDir, new RegExp(`^${prefix}-\\d+\\.${extension}$`));
  }

  /** Keeps the text of a sync file that could not be read before Sync up replaces it. */
  function backupDamagedSyncFile(raw) {
    return keepSyncFileCopy('damaged-sync-file', 'txt', (target) =>
      fs.promises.writeFile(target, raw, 'utf8')
    );
  }

  /**
   * Keeps this device's sections before something replaces them. `discarded` names the ones
   * holding edits the replacement throws away, which keeps the backup longer.
   */
  async function backupLocalProfileBeforePullApply(
    sectionKeys,
    incomingSections = null,
    reason = 'pull',
    { discarded = [] } = {}
  ) {
    try {
      const sections = profileSyncCore.scopeBackupToIncoming(
        profileSyncCore.buildLocalSections(configStore.get(), {
          preset: 'custom',
          sections: Object.fromEntries(sectionKeys.map((key) => [key, true])),
        }),
        incomingSections
      );
      await writeProfileSyncBackup('local-profile', { sections }, reason, { discarded });
    } catch (error) {
      log.warn('Failed to back up local profile before applying remote sync:', error.message);
      throw new Error(
        mainT('Remote profile was not applied because the local backup failed: {{error}}', {
          error: error?.message || String(error),
        }),
        { cause: error }
      );
    }
  }

  /**
   * Keeps a copy of sections another device wrote before this device's newer
   * edits replace them in the file. Pushing without one would lose them for good.
   * `discarded` is as for backupLocalProfileBeforePullApply.
   */
  async function backupRemoteSectionsBeforePush(remoteSections, { discarded = [] } = {}) {
    try {
      await writeProfileSyncBackup('remote-profile', { sections: remoteSections }, 'push', {
        discarded,
      });
    } catch (error) {
      log.warn('Failed to back up remote profile sections before pushing:', error.message);
      throw new Error(
        mainT('The sync file was not updated because its backup failed: {{error}}', {
          error: error?.message || String(error),
        }),
        { cause: error }
      );
    }
  }

  function extractProfileSyncBackupSections(backup, kind) {
    if (isPlainObject(backup?.sections)) {
      return Object.fromEntries(
        Object.entries(backup.sections)
          .filter(([key]) => profileSyncCore.SYNC_SCOPE_SECTION_KEYS.includes(key))
          .map(([key, value]) => [key, kind === 'remote' ? value?.data : value])
          // A damaged section is kept in the file for reference but never restored.
          .filter(([key, data]) => profileSyncCore.hasValidSectionFields(key, data))
      );
    }
    // Backups written before sections existed hold one flat profile.
    if (isPlainObject(backup?.profile)) {
      const scope = profileSyncCore.normalizeSyncScope(backup.syncScope);
      return Object.fromEntries(
        profileSyncCore
          .getScopeSectionKeys(scope)
          .map((key) => [key, profileSyncCore.projectSection(backup.profile, key)])
          .filter(([key, data]) => profileSyncCore.hasValidSectionFields(key, data))
      );
    }
    return {};
  }

  async function readProfileSyncBackup(id) {
    const match = typeof id === 'string' ? id.match(PROFILE_SYNC_BACKUP_FILE_PATTERN) : null;
    if (!match) {
      throw new Error(mainT('That backup is no longer available'));
    }
    const backupDir = path.join(app.getPath('userData'), PROFILE_SYNC_BACKUP_DIR_NAME);
    let backup;
    try {
      backup = JSON.parse(await fs.promises.readFile(path.join(backupDir, id), 'utf8'));
    } catch {
      throw new Error(mainT('That backup is no longer available'));
    }
    return {
      id,
      kind: match[1],
      // Backups written before the reason was recorded are all from syncing.
      reason:
        typeof backup?.reason === 'string'
          ? backup.reason
          : match[1] === 'remote'
            ? 'push'
            : 'pull',
      createdAt: new Date(Number(match[2])).toISOString(),
      sections: extractProfileSyncBackupSections(backup, match[1]),
    };
  }

  /**
   * Lists the backups kept before settings are replaced, newest first: `local` ones
   * hold this device's settings before a pull, an import or a restore replaced them
   * (`reason` says which), and `remote` ones hold the file's settings before this
   * device's push replaced them.
   */
  async function listProfileSyncBackups() {
    const backupDir = path.join(app.getPath('userData'), PROFILE_SYNC_BACKUP_DIR_NAME);
    let entries;
    try {
      entries = await fs.promises.readdir(backupDir);
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
    const backups = await Promise.all(
      entries
        .filter((name) => PROFILE_SYNC_BACKUP_FILE_PATTERN.test(name))
        .map((name) => readProfileSyncBackup(name).catch(() => null))
    );
    return backups
      .filter((backup) => backup && Object.keys(backup.sections).length > 0)
      .map(({ id, kind, reason, createdAt, sections }) => ({
        id,
        kind,
        reason,
        createdAt,
        sections: Object.keys(sections),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * Applies a backup on this device as an ordinary local change, so the next merge
   * run carries it to the other devices. The settings it replaces are backed up
   * first, which keeps the restore itself undoable.
   */
  async function restoreProfileSyncBackup(id) {
    const backup = await readProfileSyncBackup(id);
    return applyLocalProfileSections(backup.sections, { clearNullUiKeys: true }, 'restore');
  }

  return {
    backupDamagedSyncFile,
    backupLocalProfileBeforePullApply,
    backupRemoteSectionsBeforePush,
    listProfileSyncBackups,
    restoreProfileSyncBackup,
  };
}

module.exports = { createProfileSyncBackups };
