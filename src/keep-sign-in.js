/**
 * Keep sign-in without a keyring, as the renderer offers it: the warning, and the one call that
 * turns the choice on. The wizard's keyring notice and Settings both come through here, so the
 * choice cannot be made anywhere without the warning having been shown and accepted.
 */
import * as dialogs from './dialogs.js';
import { t } from './i18n.js';

/** Whether this setup chose to keep its Home Assistant sign-in without a keyring. */
export function keepsSignInWithoutKeyring(config) {
  return config?.homeAssistant?.keepSignInWithoutKeyring === true;
}

/**
 * Shows the warning and, once it is accepted, turns the choice on.
 *
 * @param {object} [options]
 * @param {HTMLElement|Function} [options.focusFallback] Where the keyboard goes when the warning
 *   closes and the control that opened it is gone.
 * @returns {Promise<null | {success: boolean, config?: object, error?: string}>} What main
 *   answered, or null when the warning was declined and nothing was asked of it.
 */
export async function offerToKeepSignInWithoutKeyring({ focusFallback } = {}) {
  const accepted = await dialogs.showConfirm(
    t('Stay signed in without a keyring?'),
    t(
      'Your Home Assistant sign-in will be saved without encryption, in a file in the widget settings folder. Other users of this computer cannot open the file, but any program you run can read it and control your Home Assistant. A system keyring is safer.'
    ),
    { confirmText: t('Stay signed in'), confirmClass: 'btn-danger', focusFallback }
  );
  if (accepted !== true) return null;
  return setKeepSignInWithoutKeyring(true);
}

/** Turns the choice off, which deletes the saved sign-in file. It needs no warning. */
export function stopKeepingSignInWithoutKeyring() {
  return setKeepSignInWithoutKeyring(false);
}

async function setKeepSignInWithoutKeyring(enabled) {
  try {
    const result = await window.electronAPI.setKeepSignInWithoutKeyring(enabled);
    return result || { success: false };
  } catch (error) {
    return { success: false, error: error?.message || String(error) };
  }
}
