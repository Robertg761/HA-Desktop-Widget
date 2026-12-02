'use strict';

/**
 * Writing a file so it is really on disk before anything depends on it. A rename that puts a
 * temporary file in place can reach the disk before the file's contents on some filesystems (XFS,
 * some NTFS and network setups), so after a power cut the target can be empty or garbage. Writing
 * the temporary file through these, then renaming it, closes that gap. fsync covers the file
 * whichever handle asks, so the handle is opened again after the write.
 *
 * Both take the fs to use, so a stand-in for tests (or a wrapped one) is used throughout.
 */

/**
 * @param {typeof import('fs')} fs
 * @param {string} filePath
 * @param {string} text
 * @param {Object} [options]
 * @param {string} [options.flag] As for fs.writeFile; 'wx' refuses a file that already exists.
 * @returns {Promise<void>}
 */
async function writeFileDurably(fs, filePath, text, { flag = 'w' } = {}) {
  await fs.promises.writeFile(filePath, text, { encoding: 'utf8', flag });
  const handle = await fs.promises.open(filePath, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * The same, for the shutdown path, which cannot wait.
 *
 * @param {typeof import('fs')} fs
 * @param {string} filePath
 * @param {string} text
 */
function writeFileDurablySync(fs, filePath, text) {
  fs.writeFileSync(filePath, text, 'utf8');
  const fd = fs.openSync(filePath, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { writeFileDurably, writeFileDurablySync };
