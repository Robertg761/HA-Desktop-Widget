'use strict';

/**
 * Tray quick actions: the two switches a person flips from the tray for a screen share or a game,
 * Hide Desktop Pins and Pause Hotkeys, and the Restart Widget way out.
 *
 * Both switches are session state. They are never saved or synced, so a restart (of the widget or
 * the computer) always brings pins and hotkeys back; see
 * docs/adr/0009-tray-quick-actions-are-session-state.md. This module owns the two flags and the
 * menu items; main.js supplies the effects (closing or reopening the pin windows, freeing or
 * grabbing the keys).
 *
 * @param {object} deps
 * @param {(hidden: boolean) => void} deps.applyPinsHidden - make the pin windows match the flag.
 * @param {(paused: boolean) => void} deps.applyHotkeysPaused - free or grab every global key.
 * @param {() => void} [deps.onChange] - a flag changed; the tray menu is rebuilt from it.
 * @param {{ info?: Function, warn?: Function }} [deps.log]
 */
function createTrayQuickActions({ applyPinsHidden, applyHotkeysPaused, onChange, log } = {}) {
  let pinsHidden = false;
  let hotkeysPaused = false;

  function run(effect, value, what) {
    try {
      effect?.(value);
    } catch (error) {
      log?.warn?.(`Failed to ${what}:`, error?.message || error);
    }
  }

  function setPinsHidden(hidden, reason = 'tray') {
    const next = !!hidden;
    if (next === pinsHidden) return false;
    pinsHidden = next;
    log?.info?.(`Desktop pins ${next ? 'hidden' : 'shown again'} (${reason})`);
    run(applyPinsHidden, next, next ? 'hide desktop pins' : 'show desktop pins');
    onChange?.();
    return true;
  }

  function setHotkeysPaused(paused, reason = 'tray') {
    const next = !!paused;
    if (next === hotkeysPaused) return false;
    hotkeysPaused = next;
    log?.info?.(`Global hotkeys ${next ? 'paused' : 'resumed'} (${reason})`);
    run(applyHotkeysPaused, next, next ? 'pause hotkeys' : 'resume hotkeys');
    onChange?.();
    return true;
  }

  /**
   * The tray's tick boxes. A switch that is on stays clickable even when there is nothing left to
   * hide or pause, so it can always be turned off again.
   *
   * The menu is built once, so its tick can be stale; a click flips the current flag rather than
   * trusting the tick Electron shows.
   */
  function menuItems({ t, hasPins = false, hasHotkeys = false }) {
    return [
      {
        label: t('Hide Desktop Pins'),
        type: 'checkbox',
        checked: pinsHidden,
        enabled: pinsHidden || !!hasPins,
        click: (menuItem) => {
          setPinsHidden(!pinsHidden);
          if (menuItem) menuItem.checked = pinsHidden;
        },
      },
      {
        label: t('Pause Hotkeys'),
        type: 'checkbox',
        checked: hotkeysPaused,
        enabled: hotkeysPaused || !!hasHotkeys,
        click: (menuItem) => {
          setHotkeysPaused(!hotkeysPaused);
          if (menuItem) menuItem.checked = hotkeysPaused;
        },
      },
    ];
  }

  return {
    arePinsHidden: () => pinsHidden,
    areHotkeysPaused: () => hotkeysPaused,
    setPinsHidden,
    setHotkeysPaused,
    menuItems,
  };
}

module.exports = { createTrayQuickActions };
