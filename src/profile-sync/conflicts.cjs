const path = require('path');
const { requireExistingSyncParentDirectory } = require('../cloud-sync-path.cjs');
const { validateProfileSyncCopyPaths } = require('../main-security.cjs');

const PROFILE_SYNC_MAX_APPROVED_COPY_FOLDERS = 10;

// Filenames these providers leave behind when two devices write at once. Their
// presence beside the sync file means a race already happened. OneDrive and iCloud
// name a copy after the original, so theirs are built from the file's own name.
const PROFILE_SYNC_CONFLICT_PATTERNS = [
  /\.sync-conflict-/i, // Syncthing
  /\bconflicted copy\b/i, // Dropbox
  /\(\d+\)\.json$/i, // Google Drive / generic duplicate suffix
];

function createProfileSyncConflicts({
  PROFILE_SYNC_DEFAULT_FILE_NAME,
  fs,
  app,
  mainT,
  mainTError,
  getProfileSyncConfig,
  describeSyncFileSystemError,
}) {
  const approvedCopyDestinationFolders = [];

  function approveCopyDestinationFolder(folderPath) {
    // Folders picked through the native dialog become valid copy destinations;
    // copy-profile-sync-file rejects destinations the user never selected.
    approvedCopyDestinationFolders.push(folderPath);
    if (approvedCopyDestinationFolders.length > PROFILE_SYNC_MAX_APPROVED_COPY_FOLDERS) {
      approvedCopyDestinationFolders.shift();
    }
  }

  // A sync file path the renderer may switch to: the fixed file name inside the
  // app data folder, the folder already in use, or a folder picked in the native
  // dialog during this run.
  function isApprovedProfileSyncFilePath(filePath, currentFilePath = '') {
    if (typeof filePath !== 'string' || !filePath || !path.isAbsolute(filePath)) return false;
    const resolvedPath = path.resolve(filePath);
    if (path.basename(resolvedPath) !== PROFILE_SYNC_DEFAULT_FILE_NAME) return false;
    const folder = path.dirname(resolvedPath);
    const approvedFolders = [
      app.getPath('userData'),
      currentFilePath ? path.dirname(currentFilePath) : '',
      ...approvedCopyDestinationFolders,
    ];
    return approvedFolders.some(
      (approved) => typeof approved === 'string' && approved && path.resolve(approved) === folder
    );
  }

  async function copyProfileSyncFile(fromPath, toPath) {
    try {
      const profileSync = getProfileSyncConfig();
      const configuredSyncFolder = profileSync.cloudFilePath
        ? path.dirname(profileSync.cloudFilePath)
        : '';
      const { sourcePath, destinationPath } = await validateProfileSyncCopyPaths({
        fromPath,
        toPath,
        defaultFileName: PROFILE_SYNC_DEFAULT_FILE_NAME,
        allowedSourceFolders: [configuredSyncFolder, app.getPath('userData')],
        allowedDestinationFolders: [
          configuredSyncFolder,
          app.getPath('userData'),
          ...approvedCopyDestinationFolders,
        ],
        fsModule: fs,
      });

      if (sourcePath === destinationPath) {
        return { ok: true, status: 'copied', copied: false, reason: 'same_path' };
      }

      let sourceStats;
      try {
        sourceStats = await fs.promises.stat(sourcePath);
      } catch (error) {
        if (error?.code === 'ENOENT') {
          return { ok: false, status: 'source_missing' };
        }
        throw error;
      }

      if (!sourceStats.isFile()) {
        return { ok: false, status: 'error', error: mainT('Source sync file is not a file') };
      }

      await requireExistingSyncParentDirectory(destinationPath, fs);
      try {
        // Whatever is there may be another computer's file, so it is never replaced.
        await fs.promises.copyFile(sourcePath, destinationPath, fs.constants.COPYFILE_EXCL);
        return { ok: true, status: 'copied', copied: true };
      } catch (error) {
        if (error?.code === 'EEXIST') {
          return { ok: false, status: 'destination_exists' };
        }
        throw error;
      }
    } catch (error) {
      return {
        ok: false,
        status: 'error',
        error: describeSyncFileSystemError(error) || mainTError(error),
      };
    }
  }

  async function findSyncFolderConflictCopies(filePath) {
    if (!filePath) return [];

    const folder = path.dirname(filePath);
    const extension = path.extname(filePath);
    const baseName = path.basename(filePath, extension);
    const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const escapedBase = escapeRegex(baseName);
    const escapedExtension = escapeRegex(extension);
    const namedAfterOriginal = [
      new RegExp(`^${escapedBase}-[^./\\\\]+${escapedExtension}$`, 'i'), // OneDrive: name-COMPUTER.json
      new RegExp(`^${escapedBase} \\d+${escapedExtension}$`, 'i'), // iCloud Drive: name 2.json
    ];
    try {
      const entries = await fs.promises.readdir(folder);
      return entries.filter(
        (entry) =>
          entry !== path.basename(filePath) &&
          entry.includes(baseName) &&
          [...PROFILE_SYNC_CONFLICT_PATTERNS, ...namedAfterOriginal].some((pattern) =>
            pattern.test(entry)
          )
      );
    } catch {
      // folder unreadable or gone; nothing useful to report
      return [];
    }
  }

  return {
    approveCopyDestinationFolder,
    isApprovedProfileSyncFilePath,
    copyProfileSyncFile,
    findSyncFolderConflictCopies,
  };
}

module.exports = { createProfileSyncConflicts };
