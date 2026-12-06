'use strict';

/**
 * The Unprotected sign-in: the Home Assistant sign-in kept in a plain file, for a Linux desktop
 * with no keyring whose user chose to stay signed in anyway (off by default, behind a warning).
 *
 * Everywhere else the sign-in is sealed by the system keyring, and without one it is not kept at
 * all. With the choice made, it is written here instead: one file in the app's own profile folder
 * that only its owner can open, holding either the browser authorization or the access token,
 * whichever is in use. Nothing encrypts it, so any program running as this user can read it. It is
 * deleted when the choice is turned off, and moved into the keyring once one is available.
 *
 * This module is the file. The OAuth client (ha-oauth.cjs) keeps the browser authorization in it,
 * and main.js the access token.
 */

const nodeFs = require('fs');
const path = require('path');

const UNPROTECTED_SIGN_IN_FILE = 'home-assistant-sign-in.unprotected.json';
const UNPROTECTED_SIGN_IN_VERSION = 1;

const isText = (value) => typeof value === 'string' && value.length > 0;

/**
 * Whether this setup chose to keep its sign-in without a keyring.
 *
 * @param {object} config
 * @returns {boolean}
 */
function keepsSignInWithoutKeyring(config) {
  return config?.homeAssistant?.keepSignInWithoutKeyring === true;
}

// A sign-in as the file holds it, or null for anything else: only the fields of its kind.
function toSignIn(value) {
  if (value?.kind === 'token' && isText(value.token)) {
    return { kind: 'token', token: value.token };
  }
  if (
    value?.kind === 'oauth' &&
    isText(value.baseUrl) &&
    isText(value.clientId) &&
    isText(value.redirectUri) &&
    isText(value.refreshToken)
  ) {
    return {
      kind: 'oauth',
      baseUrl: value.baseUrl,
      clientId: value.clientId,
      redirectUri: value.redirectUri,
      refreshToken: value.refreshToken,
    };
  }
  return null;
}

/**
 * @typedef {{ kind: 'token', token: string }
 *   | { kind: 'oauth', baseUrl: string, clientId: string, redirectUri: string,
 *       refreshToken: string }} UnprotectedSignIn
 */

/**
 * @param {object} options
 * @param {string} options.userDataPath The app's profile folder.
 * @param {typeof import('fs')} [options.fs]
 * @returns {{
 *   path: string,
 *   read: () => UnprotectedSignIn | null,
 *   write: (signIn: UnprotectedSignIn) => void,
 *   clear: () => void,
 * }} `read` gives null when there is no file or it is not one this module wrote. `write` replaces
 *   whatever was kept, and `clear` deletes the file; both throw when the file system refuses.
 */
function createUnprotectedSignIn({ userDataPath, fs = nodeFs }) {
  const filePath = path.join(userDataPath, UNPROTECTED_SIGN_IN_FILE);
  // The app is the file's only writer, so it is read once and remembered.
  let known;

  function read() {
    if (known !== undefined) return known;
    try {
      const stored = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      known = stored?.version === UNPROTECTED_SIGN_IN_VERSION ? toSignIn(stored) : null;
    } catch {
      known = null;
    }
    return known;
  }

  // Beside the file, under one name: a crash mid-write leaves at most this, which the next write
  // replaces and clear() deletes.
  const temporaryPath = `${filePath}.tmp`;

  function removeTemporaryFile() {
    try {
      fs.unlinkSync(temporaryPath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }

  function write(signIn) {
    const kept = toSignIn(signIn);
    if (!kept) throw new Error('Not a Home Assistant sign-in');
    fs.mkdirSync(userDataPath, { recursive: true });
    // Written beside the file with its final permissions, then moved over it: the sign-in is never
    // on disk readable by anyone else, and a crash leaves the old file or the new one, whole. It
    // is on disk before the move, as config.json is, so a power cut cannot leave it empty.
    try {
      removeTemporaryFile();
      const fd = fs.openSync(temporaryPath, 'wx', 0o600);
      try {
        fs.fchmodSync(fd, 0o600);
        fs.writeFileSync(
          fd,
          `${JSON.stringify({ version: UNPROTECTED_SIGN_IN_VERSION, ...kept }, null, 2)}\n`,
          'utf8'
        );
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(temporaryPath, filePath);
    } catch (error) {
      try {
        removeTemporaryFile();
      } catch {
        // Best-effort cleanup only.
      }
      throw error;
    }
    known = kept;
  }

  function clear() {
    try {
      fs.unlinkSync(filePath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    known = null;
    removeTemporaryFile();
  }

  return { path: filePath, read, write, clear };
}

/**
 * At start: withdraws the choice anywhere but Linux, the one system that can be without a keyring.
 * A profile copied from such a session does not bring the choice, or a reason to write the
 * sign-in in plain text, to another system.
 *
 * @param {object} config Changed in place.
 * @param {string} platform
 * @returns {boolean} Whether the choice was there to withdraw.
 */
function withdrawChoiceOffLinux(config, platform) {
  if (platform === 'linux' || !keepsSignInWithoutKeyring(config)) return false;
  delete config.homeAssistant.keepSignInWithoutKeyring;
  return true;
}

/**
 * Before a save: remembers what the Unprotected sign-in holds, for a save that changes it and
 * then fails to reach config.json. The config goes back to what it was, and so must the file: a
 * token left in it by a choice that was never saved would be a plain token nobody chose to keep.
 *
 * @param {ReturnType<typeof createUnprotectedSignIn>} unprotectedSignIn
 * @returns {() => void} Puts back what it held. Throws when the file system refuses.
 */
function rememberUnprotectedSignIn(unprotectedSignIn) {
  const before = unprotectedSignIn.read();
  return () => {
    if (JSON.stringify(unprotectedSignIn.read()) === JSON.stringify(before)) return;
    if (before) unprotectedSignIn.write(before);
    else unprotectedSignIn.clear();
  };
}

/**
 * At start: gives a setup whose saved config holds no access token the one kept in the Unprotected
 * sign-in, when it chose to keep its sign-in there. A config that signs in through the browser, or
 * holds a token of its own (sealed or not), is left alone.
 *
 * @param {object} config Changed in place.
 * @param {ReturnType<typeof createUnprotectedSignIn>} unprotectedSignIn
 * @param {(token: unknown) => boolean} isMissingToken Whether a token is absent or the placeholder.
 * @returns {boolean} Whether the config now holds the kept token.
 */
function adoptUnprotectedToken(config, unprotectedSignIn, isMissingToken) {
  if (!keepsSignInWithoutKeyring(config)) return false;
  const homeAssistant = config.homeAssistant;
  if (homeAssistant.authMethod === 'oauth' || homeAssistant.tokenEncrypted) return false;
  if (!isMissingToken(homeAssistant.token)) return false;
  const kept = unprotectedSignIn.read();
  if (kept?.kind !== 'token') return false;
  homeAssistant.token = kept.token;
  // The token is here, so nothing has to be entered again.
  delete config.tokenResetReason;
  return true;
}

/**
 * At save: keeps an access token that could not be sealed in the Unprotected sign-in, when this
 * setup chose that. Throws when the file cannot be written.
 *
 * @param {object} config
 * @param {string} token
 * @param {ReturnType<typeof createUnprotectedSignIn>} unprotectedSignIn
 * @returns {boolean} Whether the token is kept there. False means it is kept nowhere.
 */
function keepTokenUnprotected(config, token, unprotectedSignIn) {
  if (!keepsSignInWithoutKeyring(config) || !isText(token)) return false;
  const kept = unprotectedSignIn.read();
  if (kept?.kind !== 'token' || kept.token !== token) {
    unprotectedSignIn.write({ kind: 'token', token });
  }
  return true;
}

/**
 * Deletes the Unprotected sign-in if it holds an access token (a browser authorization there is
 * the OAuth client's to delete). Throws when the file cannot be deleted.
 *
 * @param {ReturnType<typeof createUnprotectedSignIn>} unprotectedSignIn
 * @returns {boolean} Whether there was one to delete.
 */
function forgetUnprotectedToken(unprotectedSignIn) {
  if (unprotectedSignIn.read()?.kind !== 'token') return false;
  unprotectedSignIn.clear();
  return true;
}

module.exports = {
  UNPROTECTED_SIGN_IN_FILE,
  adoptUnprotectedToken,
  createUnprotectedSignIn,
  forgetUnprotectedToken,
  keepTokenUnprotected,
  keepsSignInWithoutKeyring,
  rememberUnprotectedSignIn,
  withdrawChoiceOffLinux,
};
