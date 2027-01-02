'use strict';

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { OAUTH_CREDENTIALS_FILE } = require('./ha-oauth.cjs');
const { UNPROTECTED_SIGN_IN_FILE } = require('./unprotected-sign-in.cjs');
const {
  CLOUD_SYNC_CREDENTIALS_FILE,
  CLOUD_SYNC_LAST_ACCOUNT_FILE,
} = require('./cloud-sync-client.cjs');
const { CONFIG_FILE_NAME } = require('./main-config-store.cjs');

// The original installation owns the root config and keyring ciphertext forever. Each new
// installation gets the same file layout in a private directory. There is only one copy of
// homeAssistant per installation, so edits, token rotation and profile pulls cannot diverge.
const ORIGINAL = 'original';
const validId = (id) =>
  typeof id === 'string' &&
  (id === ORIGINAL || /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id));
const validName = (name) => typeof name === 'string' && name.trim() && name.length <= 64;

/**
 * @param {string} root
 */
function openServerRegistry(root) {
  const file = path.join(root, 'servers.json');
  let pendingRemoval;
  let current = { activeId: ORIGINAL, servers: [{ id: ORIGINAL, name: 'Home Assistant' }] };
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    const servers = saved.servers.map(({ id, name }) => ({ id, name }));
    if (
      !servers.every(({ id, name }) => validId(id) && validName(name)) ||
      new Set(servers.map(({ id }) => id)).size !== servers.length ||
      !servers.some(({ id }) => id === saved.activeId)
    ) {
      throw new Error('Invalid server registry');
    }
    current = { activeId: saved.activeId, servers };
    if (validId(saved.pendingRemoval) && !servers.some(({ id }) => id === saved.pendingRemoval)) {
      pendingRemoval = saved.pendingRemoval;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const directory = (id) => (id === ORIGINAL ? root : path.join(root, 'servers', id));
  // Fixed for the lifetime of this process, including late OAuth callbacks during shutdown.
  const activeDirectory = directory(current.activeId);

  function save(next) {
    fs.mkdirSync(root, { recursive: true });
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      const data = JSON.stringify({ ...next, pendingRemoval }, null, 2);
      fs.writeFileSync(temp, data, { mode: 0o600, flush: true });
      fs.renameSync(temp, file);
      current = next;
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  function purge(id) {
    if (id !== ORIGINAL) {
      fs.rmSync(directory(id), { recursive: true, force: true });
      return;
    }
    // The original shares its directory with Electron and unrelated application data.
    for (const name of fs.readdirSync(root)) {
      if (
        [
          CONFIG_FILE_NAME,
          OAUTH_CREDENTIALS_FILE,
          UNPROTECTED_SIGN_IN_FILE,
          CLOUD_SYNC_CREDENTIALS_FILE,
          CLOUD_SYNC_LAST_ACCOUNT_FILE,
        ].some((base) => name === base || (name.startsWith(base + '.') && name.endsWith('.tmp'))) ||
        /^config\.(backup|pre-save|migration|corrupt)(\..*)?\.json$/.test(name)
      ) {
        fs.rmSync(path.join(root, name), { force: true });
      }
    }
  }

  // A crash between removing a listing and deleting its secrets must not undo the deletion.
  function finishRemoval() {
    if (!pendingRemoval) return;
    purge(pendingRemoval);
    pendingRemoval = undefined;
    save(current);
  }
  finishRemoval();

  // The switch callback commits only after the outgoing store has drained. Failure to flush
  // leaves both the running process and the next launch on the outgoing server.
  async function change({ action, id, name }, restart) {
    finishRemoval();
    const { activeId, servers } = current;
    if (action !== 'add' && !servers.some((server) => server.id === id)) {
      throw new Error('Unknown server');
    }
    if (action === 'add' || action === 'rename') {
      if (!validName(name)) throw new Error('Invalid server name');
      name = name.trim();
      if (
        servers.some((server) => server.name === name && (action === 'add' || server.id !== id))
      ) {
        throw new Error('Duplicate server name');
      }
    }
    switch (action) {
      case 'add': {
        const newId = randomUUID();
        await restart(() => save({ activeId: newId, servers: [...servers, { id: newId, name }] }));
        break;
      }
      case 'switch':
        if (id !== activeId) await restart(() => save({ activeId: id, servers }));
        break;
      case 'rename':
        save({
          activeId,
          servers: servers.map((server) => (server.id === id ? { id, name } : server)),
        });
        break;
      case 'remove':
        if (id === activeId) throw new Error('Cannot remove the active server');
        pendingRemoval = id;
        try {
          save({ activeId, servers: servers.filter((server) => server.id !== id) });
        } catch (error) {
          pendingRemoval = undefined;
          throw error;
        }
        finishRemoval();
        break;
      default:
        throw new Error('Invalid server action');
    }
    return current;
  }

  return {
    activeDirectory,
    selectedDirectory: () => directory(current.activeId),
    isOriginal: current.activeId === ORIGINAL,
    snapshot: () => current,
    change,
  };
}

module.exports = { openServerRegistry };
