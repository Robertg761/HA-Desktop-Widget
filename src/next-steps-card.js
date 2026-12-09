/**
 * The Next card: what a newcomer can do once their first page is made. A first page shows a
 * handful of tiles and nothing of what the app is for beyond them: desktop pins, the popup hotkey,
 * the search, the Right now page, starting with the computer, and where the app goes when its
 * window is closed. The card says each in a line, sets the popup hotkey with one click, and
 * offers the two switches a new install has off.
 *
 * It is offered to a new install only (the First-run wizard says when it meets one), shows under
 * the tiles once a page has any, and stays until it is dismissed, which is for good. That it was
 * offered, seen and dismissed is kept in this computer's localStorage rather than in the
 * settings: profile sync would otherwise carry one computer's dismissal, or its offer, to another.
 *
 * On Hyprland's desktop layer the widget sits underneath normal windows, so there the card is
 * where the popup hotkey is set up, and it shows as soon as setup is over, tiles or not.
 */
import log from './logger.js';
import { createActionButton, createTextElement } from './dom-elements.js';
import { showToast } from './dialogs.js';
import { describeHotkeyFailure, formatHotkey } from './hotkeys.js';
import { isConfigured } from './connection.js';
import { isRightNowPageEnabled } from './right-now.js';
import { getLocaleState, t } from './i18n.js';
import accelerators from './accelerators.cjs';

const NEXT_STEPS_KEY = 'ha-widget:next-steps';
const OFFERED = 'offered';
// Offered, and seen once: the page went to it then, and does not go again.
const SHOWN = 'shown';
const DISMISSED = 'dismissed';

/** The popup hotkey the card sets with one click: the first of the suggestions in Settings. */
export const SUGGESTED_POPUP_HOTKEY = 'Ctrl+Shift+Space';

function readNextSteps(storage) {
  try {
    return storage?.getItem(NEXT_STEPS_KEY) ?? null;
  } catch {
    return null;
  }
}

function writeNextSteps(storage, value) {
  try {
    storage?.setItem(NEXT_STEPS_KEY, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {object} app What the card needs from the rest of the app.
 * @param {() => object} app.getConfig The current configuration.
 * @param {() => boolean} app.hasDashboardEntities Whether any page has tiles.
 * @param {(change: object | ((config: object) => void), options?: object) => Promise<unknown>} app.updateConfig
 *   The config store's update (src/config-store.js).
 * @param {() => (void | Promise<void>)} app.openHotkeySettings Opens Settings on its Hotkeys tab.
 * @param {() => HTMLElement | null} [app.getHost] Where the card goes: the end of the page.
 * @param {() => HTMLElement | null} [app.getFocusFallback] What takes the keyboard when the card
 *   it was in is dismissed: by default the page tab that is open, else the first tile.
 * @param {Storage} [app.storage] Where the offer and the dismissal are kept.
 */
export function createNextStepsCard({
  getConfig,
  hasDashboardEntities,
  updateConfig,
  openHotkeySettings,
  getHost = () => document.querySelector('.widget-content'),
  getFocusFallback = () =>
    document.querySelector('.quick-access-tab-link[aria-selected="true"]') ||
    document.querySelector('#quick-controls [tabindex="0"], #quick-controls button'),
  storage = globalThis.localStorage,
}) {
  let card = null;
  // What the card is drawn from: asked of the main process once, when the card first shows.
  // Asked again (refresh) when something outside the card may have changed an answer.
  let facts = null;
  let factsRequest = null;
  let refreshing = null;
  // When the card appeared: the hotkey check on Hyprland counts only a press made after that.
  let shownAt = 0;
  // A storage that cannot be written (private mode, a full disk) still dismisses for this run.
  let dismissedThisRun = false;
  // The same for having been seen: the page goes to the card once, not at every showing.
  let shownThisRun = false;
  // What the card on screen was drawn from, to draw it again when any of it changes.
  let drawnFrom = '';
  // Why the last try at the hotkey failed, kept so a card drawn again still says it.
  let hotkeyError = '';

  const api = () => window.electronAPI;
  const platform = () => api()?.platform;
  const status = () => (dismissedThisRun ? DISMISSED : readNextSteps(storage));
  const onOffer = () => status() === OFFERED || status() === SHOWN;
  // Windows and macOS show the widget for as long as the hotkey is held, unless Settings says to
  // toggle; Linux shortcuts report no key release, so there a press always toggles.
  const holdsToShow = () => platform() !== 'linux' && !getConfig()?.popupHotkeyToggleMode;

  /**
   * A new install has reached the wizard: the card is owed to it, unless it was dismissed.
   * @returns {boolean} Whether the card is on offer.
   */
  function offer() {
    if (status() === null) writeNextSteps(storage, OFFERED);
    return onOffer();
  }

  function dismiss() {
    // The keyboard does not fall off the page with the card: it goes to the page above it.
    const hadFocus = !!card?.contains(document.activeElement);
    dismissedThisRun = true;
    writeNextSteps(storage, DISMISSED);
    remove();
    if (hadFocus) getFocusFallback()?.focus?.({ preventScroll: true });
  }

  function remove() {
    card?.remove();
    card = null;
  }

  // The answers the card waits for. Each is asked for alone: one that fails leaves its part of
  // the card out, not the card.
  async function loadFacts() {
    const ask = async (request, fallback) => {
      try {
        return (await request()) ?? fallback;
      } catch (error) {
        log.warn('Could not load a part of the Next card:', error);
        return fallback;
      }
    };
    const [desktop, hotkeyAvailable, login] = await Promise.all([
      ask(() => api().getDesktopInfo?.(), null),
      ask(() => api().isPopupHotkeyAvailable?.(), false),
      ask(() => api().getLoginItemSettings?.(), null),
    ]);
    return {
      hyprland: !!desktop?.hyprland,
      hyprlandLayer: !!desktop?.hyprland && !!desktop?.layerMode,
      trayMissing: desktop?.trayMissing === true,
      // macOS only: whether the hotkey may already listen to the keyboard.
      accessibilityGranted: desktop?.accessibilityGranted !== false,
      hotkeyAvailable: hotkeyAvailable === true,
      login,
    };
  }

  /**
   * Asks main again for what the card is drawn from. For when something outside the card may
   * have changed an answer: Settings closed (start at login), the window came back from the
   * system's settings (Accessibility on a Mac), a tray host appeared. Does nothing until the
   * card has loaded its answers once; the caller syncs afterwards.
   */
  function refresh() {
    if (!facts || !onOffer()) return Promise.resolve();
    refreshing ||= loadFacts()
      .then((loaded) => {
        facts = loaded;
      })
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  }

  // Closing the window hides the widget instead of quitting it. Where its icon is depends on the
  // system, and a Linux desktop with no tray host (stock GNOME) shows none at all.
  function describeWhereItGoes() {
    if (platform() === 'darwin') {
      return t('Closing the window leaves the widget running in the menu bar.');
    }
    if (platform() === 'win32') {
      return t(
        'Closing the window leaves the widget running in the notification area, by the clock or under the ^ arrow there.'
      );
    }
    return facts.trayMissing
      ? t(
          'Closing the window leaves the widget running. Open it from your app launcher to bring it back.'
        )
      : t('Closing the window leaves the widget running in the tray.');
  }

  function tip(text) {
    return createTextElement('li', 'next-steps-tip', text);
  }

  // The popup hotkey, as it stands: set already, to set with one click, or (on Hyprland) to set
  // up in Settings and bind in Hyprland, with a check that the binding works. On Hyprland the app
  // can only register a shortcut target; the key is a bind in the person's own configuration, so
  // one click here could not set it.
  function renderHotkey(item) {
    item.replaceChildren();
    const hotkey = getConfig()?.popupHotkey;
    if (facts.hyprland) {
      item.appendChild(
        createTextElement(
          'p',
          '',
          facts.hyprlandLayer
            ? t(
                'On Hyprland the widget sits underneath normal windows. A popup hotkey brings it forward: set one in Settings, such as {{hotkey}}, then copy its binding into your Hyprland configuration.',
                { hotkey: 'SUPER + SHIFT + H' }
              )
            : t(
                'A popup hotkey brings the widget in front of other windows: set one in Settings, such as {{hotkey}}, then copy its binding into your Hyprland configuration.',
                { hotkey: 'SUPER + SHIFT + H' }
              )
        )
      );
      const actions = document.createElement('div');
      actions.className = 'next-steps-actions';
      const note = createTextElement('p', 'next-steps-note', '');
      note.setAttribute('role', 'status');
      if (hotkey) {
        item.appendChild(
          createTextElement(
            'p',
            '',
            t('Press your popup hotkey, then check that the widget received it.')
          )
        );
        const check = actions.appendChild(
          createActionButton(t('Check popup hotkey'), 'btn btn-secondary btn-sm', async () => {
            try {
              const current = await api().getDesktopIntegration();
              const activation = current?.lastActivation;
              const received =
                activation?.id === 'popup-toggle' && Date.parse(activation.at) >= shownAt;
              note.textContent = received
                ? t('Popup hotkey received. You can use it to bring the widget forward.')
                : t(
                    'No popup hotkey received yet. Press your configured hotkey, then check again.'
                  );
            } catch {
              note.textContent = t('Could not check the hotkey. Try again.');
            }
          })
        );
        check.id = 'next-steps-check-hotkey';
      }
      const setUp = actions.appendChild(
        createActionButton(t('Set up hotkeys'), 'btn btn-secondary btn-sm', () =>
          openHotkeySettings()
        )
      );
      setUp.id = 'next-steps-set-up-hotkeys';
      item.append(actions, note);
      return;
    }
    if (hotkey) {
      const named = { hotkey: formatHotkey(hotkey) };
      item.appendChild(
        createTextElement(
          'p',
          '',
          holdsToShow()
            ? t(
                'Your popup hotkey is {{hotkey}}: hold it down to bring the widget in front of other windows.',
                named
              )
            : t(
                'Your popup hotkey is {{hotkey}}: it brings the widget in front of other windows.',
                named
              )
        )
      );
      return;
    }
    item.appendChild(
      createTextElement(
        'p',
        '',
        holdsToShow()
          ? t(
              'A popup hotkey brings the widget in front of other windows from anywhere, for as long as you hold it down.'
            )
          : t('A popup hotkey brings the widget in front of other windows from anywhere.')
      )
    );
    let permission = null;
    if (platform() === 'darwin' && !facts.accessibilityGranted) {
      // Said before the button is pressed: the system's prompt arrives with no reason of its own.
      permission = createTextElement(
        'p',
        'next-steps-note',
        t('macOS will ask you to allow HA Desktop Widget under Accessibility so the hotkey works.')
      );
      permission.id = 'next-steps-hotkey-permission';
      item.appendChild(permission);
    }
    const note = createTextElement('p', 'next-steps-note', hotkeyError);
    note.setAttribute('role', 'alert');
    const fail = (message) => {
      hotkeyError = message;
      note.textContent = message;
    };
    // Busy rather than disabled while main answers: a disabled button drops the keyboard's focus.
    let setting = false;
    const use = createActionButton(
      t('Use {{hotkey}}', { hotkey: formatHotkey(SUGGESTED_POPUP_HOTKEY) }),
      'btn btn-secondary btn-sm',
      async () => {
        if (setting) return;
        setting = true;
        use.setAttribute('aria-busy', 'true');
        fail('');
        try {
          const result = await api().registerPopupHotkey(SUGGESTED_POPUP_HOTKEY);
          if (!result?.success) {
            fail(describeHotkeyFailure(result, t('Failed to set popup hotkey')));
            return;
          }
          // Main has saved it; the renderer's copy follows without a second save.
          await updateConfig(
            (config) => {
              config.popupHotkey = SUGGESTED_POPUP_HOTKEY;
            },
            { persist: false }
          );
          showToast(
            // Said as Settings says it, should a desktop the card did not expect need a binding.
            result.binding?.requiresCompositorBinding
              ? t('Shortcut target registered. Copy its binding from the Hyprland shortcuts panel.')
              : t('Popup hotkey set to {{hotkey}}', {
                  hotkey: formatHotkey(SUGGESTED_POPUP_HOTKEY),
                }),
            'success'
          );
          // A change that is not saved from here redraws nothing by itself: the card does, to
          // name the hotkey where the button was.
          sync(lastOptions);
        } catch (error) {
          log.error('Failed to set the popup hotkey from the Next card:', error);
          fail(t('Failed to set popup hotkey'));
        } finally {
          setting = false;
          use.setAttribute('aria-busy', 'false');
        }
      }
    );
    use.id = 'next-steps-use-hotkey';
    if (permission) use.setAttribute('aria-describedby', permission.id);
    const actions = document.createElement('div');
    actions.className = 'next-steps-actions';
    actions.appendChild(use);
    item.append(actions, note);
  }

  // A switch as Settings draws one: the label holds the box, and what it does is said under it.
  function checkboxRow(id, labelText, checked, onChange, helpText = '') {
    const row = document.createElement('div');
    row.className = 'form-group next-steps-switch';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = id;
    box.checked = checked;
    const label = document.createElement('label');
    label.append(box, labelText);
    row.appendChild(label);
    if (helpText) {
      const help = createTextElement('p', 'form-help', helpText);
      help.id = `${id}-help`;
      box.setAttribute('aria-describedby', help.id);
      row.appendChild(help);
    }
    // One change at a time, and never disabled meanwhile: a disabled box drops the keyboard's
    // focus. A change made while the last one is still being saved is put back.
    let saving = false;
    box.addEventListener('change', async () => {
      const wanted = box.checked;
      if (saving) {
        box.checked = !wanted;
        return;
      }
      saving = true;
      try {
        if ((await onChange(wanted)) === false) box.checked = !wanted;
      } catch (error) {
        log.error('Failed to change a setting from the Next card:', error);
        box.checked = !wanted;
        showToast(
          t('Settings could not be saved. No configuration changes were applied.'),
          'error'
        );
      } finally {
        saving = false;
      }
    });
    return row;
  }

  function build() {
    const config = getConfig();
    const element = document.createElement('section');
    element.id = 'next-steps-card';
    element.className = 'next-steps-card';
    element.setAttribute('aria-labelledby', 'next-steps-title');
    const title = createTextElement('h3', 'next-steps-title', t('What to try next'));
    title.id = 'next-steps-title';
    element.appendChild(title);

    const tips = document.createElement('ul');
    tips.className = 'next-steps-tips';
    tips.appendChild(tip(t('Right-click a tile to pin it to your desktop.')));
    if (facts.hotkeyAvailable || facts.hyprland) {
      const item = document.createElement('li');
      item.id = 'next-steps-hotkey';
      item.className = 'next-steps-tip next-steps-hotkey';
      // Takes the keyboard when its button goes, once the hotkey is set.
      item.tabIndex = -1;
      renderHotkey(item);
      tips.appendChild(item);
    }
    tips.appendChild(
      tip(
        t('Press {{shortcut}} to search entities, run commands and switch pages.', {
          shortcut: accelerators.formatAccelerator('CommandOrControl+K', platform()),
        })
      )
    );
    if (isRightNowPageEnabled(config)) {
      tips.appendChild(
        tip(t('The Right now page gathers what is on and what needs you, from every page.'))
      );
    }
    tips.appendChild(tip(describeWhereItGoes()));
    element.appendChild(tips);

    // Both are off on a new install and stay off unless ticked here: the card changes nothing by
    // being shown or dismissed.
    if (facts.login && facts.login.supported !== false) {
      element.appendChild(
        checkboxRow(
          'next-steps-start-at-login',
          t('Start with my computer'),
          facts.login.openAtLogin === true,
          async (wanted) => {
            const result = await api().setLoginItemSettings(wanted);
            if (result?.success === false) {
              showToast(t('Failed to update Start at login setting'), 'warning', 3000);
              return false;
            }
            facts.login = { ...facts.login, openAtLogin: wanted };
            return true;
          }
        )
      );
    }
    element.appendChild(
      checkboxRow(
        'next-steps-usage-ping',
        t('Count this install (anonymous, once a day)'),
        config?.updates?.anonymousUsagePing === true,
        async (wanted) => {
          await updateConfig({
            updates: { ...getConfig()?.updates, anonymousUsagePing: wanted },
          });
          return true;
        },
        t(
          'Once a day, send a random install ID, the app version, and your operating system so the developer can see how many people use the app. Nothing about your Home Assistant, entities, or settings is sent.'
        )
      )
    );

    const footer = document.createElement('div');
    footer.className = 'next-steps-actions next-steps-footer';
    const gotIt = createActionButton(t('Got it'), 'btn btn-primary btn-sm', dismiss);
    gotIt.id = 'next-steps-got-it';
    footer.appendChild(gotIt);
    element.appendChild(footer);
    return element;
  }

  // What the card says depends on: the language, the settings it names, and main's answers.
  function signature() {
    const config = getConfig();
    return JSON.stringify([
      getLocaleState()?.activeLocale || '',
      config?.popupHotkey || '',
      holdsToShow(),
      isRightNowPageEnabled(config),
      config?.updates?.anonymousUsagePing === true,
      facts,
    ]);
  }

  function draw(host) {
    // A card drawn again keeps the keyboard where it was, by the id of what had focus; a button
    // that is gone (the hotkey is set now) hands it to the line that took its place.
    const hadFocus = !!card?.contains(document.activeElement);
    const focusId = hadFocus ? document.activeElement.id : '';
    card?.remove();
    card = build();
    drawnFrom = signature();
    host.appendChild(card);
    if (hadFocus) {
      const target =
        (focusId && document.getElementById(focusId)) || card.querySelector('#next-steps-hotkey');
      target?.focus({ preventScroll: true });
    }
  }

  // What sync was last asked with, for the sync that follows the answers from main.
  let lastOptions = {};

  /**
   * Shows or removes the card to match the app as it is now.
   * @param {object} [options]
   * @param {boolean} [options.blocked] The renderer's own reasons to keep it away: the wizard is
   *   showing, Home Assistant is not connected, this is a desktop pin window.
   * @returns {boolean} Whether the card is showing.
   */
  function sync(options = {}) {
    lastOptions = options;
    const host = getHost();
    if (options.blocked || !host || !onOffer() || !isConfigured(getConfig())) {
      remove();
      return false;
    }
    if (!facts) {
      // Asked once; the card is drawn when the answers are in, if it is still wanted then.
      factsRequest ||= loadFacts().then((loaded) => {
        facts = loaded;
        sync(lastOptions);
      });
      return false;
    }
    if (!hasDashboardEntities() && !facts.hyprlandLayer) {
      remove();
      return false;
    }
    if (!card?.isConnected) {
      shownAt = Date.now();
      draw(host);
      // The first time only: a first page of a few tiles leaves the card in view, a full one
      // would hide that it is there. Coming back after a reconnect, it leaves the page alone.
      if (status() === OFFERED && !shownThisRun) {
        shownThisRun = true;
        writeNextSteps(storage, SHOWN);
        card.scrollIntoView?.({ block: 'nearest' });
      }
      return true;
    }
    if (drawnFrom !== signature()) draw(host);
    // Still the last thing on the page, after whatever else was drawn meanwhile.
    else if (card.nextElementSibling) host.appendChild(card);
    return true;
  }

  return {
    offer,
    dismiss,
    refresh,
    sync,
    /** Whether the card is showing. */
    get visible() {
      return !!card?.isConnected;
    },
  };
}
