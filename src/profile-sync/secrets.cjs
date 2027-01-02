const { Buffer } = require('buffer');

// Chromium seals an empty string to an empty buffer on some platforms (Linux with a
// Secret Service keyring), and a recovery record needs a value for every secret. The old
// passphrase of a file that is not encrypted yet is empty, so each secret is stored behind
// this marker. Records written before it existed hold the bare secret.
const PROFILE_SYNC_SEALED_SECRET_MARKER = '\u0001ha1:';

function createProfileSyncSecrets({
  isSecureProfileSyncStorageAvailable,
  process,
  safeStorage,
  mainT,
  log,
  profileSyncRuntime,
  getProfileSyncConfig,
}) {
  function decodeStoredProfileSyncPassphrase() {
    const profileSync = getProfileSyncConfig();
    profileSyncRuntime.passphraseWarning = '';
    if (!profileSync.rememberPassphrase || !profileSync.storedPassphrase) {
      return '';
    }

    if (profileSync.passphraseEncrypted) {
      if (!safeStorage.isEncryptionAvailable()) {
        profileSyncRuntime.passphraseWarning = mainT(
          'Stored passphrase could not be decrypted on this system.'
        );
        return '';
      }
      try {
        const encryptedBuffer = Buffer.from(profileSync.storedPassphrase, 'base64');
        return safeStorage.decryptString(encryptedBuffer);
      } catch (error) {
        log.warn('Failed to decrypt remembered profile sync passphrase:', error.message);
        profileSyncRuntime.passphraseWarning = mainT('Stored passphrase could not be decrypted.');
        return '';
      }
    }

    return profileSync.storedPassphrase;
  }

  /** Drops the sync passphrase from this device, for a file that no longer needs one. */
  function forgetProfileSyncPassphrase(profileSync) {
    profileSync.rememberPassphrase = false;
    profileSync.passphraseEncrypted = false;
    profileSync.storedPassphrase = '';
    profileSyncRuntime.passphraseSession = '';
    profileSyncRuntime.passphraseWarning = '';
  }

  function persistRememberedProfileSyncPassphrase(passphrase, remember) {
    const profileSync = getProfileSyncConfig();

    // An empty passphrase has nothing to remember, and sealing it would store nothing.
    if (!remember || !passphrase) {
      profileSync.rememberPassphrase = false;
      profileSync.passphraseEncrypted = false;
      profileSync.storedPassphrase = '';
      profileSyncRuntime.passphraseSession = passphrase || '';
      return { remembered: false, encrypted: false };
    }

    profileSync.rememberPassphrase = true;
    profileSyncRuntime.passphraseSession = passphrase || '';
    profileSyncRuntime.passphraseWarning = '';

    if (safeStorage.isEncryptionAvailable()) {
      try {
        const encrypted = safeStorage.encryptString(passphrase || '');
        profileSync.storedPassphrase = encrypted.toString('base64');
        profileSync.passphraseEncrypted = true;
        return { remembered: true, encrypted: true };
      } catch (error) {
        log.warn('Failed to encrypt remembered profile sync passphrase:', error.message);
      }
    }

    profileSync.rememberPassphrase = false;
    profileSync.passphraseEncrypted = false;
    profileSync.storedPassphrase = '';
    profileSyncRuntime.passphraseWarning = mainT(
      'Passphrase will only be kept for this session because OS encryption is unavailable.'
    );
    return { remembered: false, encrypted: false };
  }

  function getActiveProfileSyncPassphrase() {
    if (profileSyncRuntime.passphraseSession) {
      return profileSyncRuntime.passphraseSession;
    }
    const remembered = decodeStoredProfileSyncPassphrase();
    if (remembered) {
      profileSyncRuntime.passphraseSession = remembered;
    }
    return remembered;
  }

  function sealProfileSyncTransitionSecret(secret) {
    if (!isSecureProfileSyncStorageAvailable(safeStorage, process.platform)) {
      throw new Error(
        mainT('Secure OS credential storage is required to change an active sync passphrase safely')
      );
    }
    const encrypted = safeStorage.encryptString(
      PROFILE_SYNC_SEALED_SECRET_MARKER + (typeof secret === 'string' ? secret : '')
    );
    if (!encrypted?.length) {
      throw new Error(
        mainT('Secure OS credential storage is required to change an active sync passphrase safely')
      );
    }
    return encrypted.toString('base64');
  }

  function unsealProfileSyncTransitionSecret(encryptedSecret) {
    if (!isSecureProfileSyncStorageAvailable(safeStorage, process.platform)) {
      throw new Error(
        mainT('Secure OS credential storage is unavailable for pending sync-key recovery')
      );
    }
    try {
      const secret = safeStorage.decryptString(Buffer.from(encryptedSecret, 'base64'));
      return secret.startsWith(PROFILE_SYNC_SEALED_SECRET_MARKER)
        ? secret.slice(PROFILE_SYNC_SEALED_SECRET_MARKER.length)
        : secret;
    } catch {
      throw new Error(mainT('Pending sync-key recovery credentials could not be decrypted'));
    }
  }

  return {
    decodeStoredProfileSyncPassphrase,
    forgetProfileSyncPassphrase,
    persistRememberedProfileSyncPassphrase,
    getActiveProfileSyncPassphrase,
    sealProfileSyncTransitionSecret,
    unsealProfileSyncTransitionSecret,
  };
}

module.exports = { createProfileSyncSecrets };
