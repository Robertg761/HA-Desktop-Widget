/**
 * The First-run wizard: the three steps a new install walks through (welcome, Home Assistant
 * address, browser authorization) before it has a connection. Once it has one, the wizard hands
 * over to the Starter (the dialog that makes the first page) with no step of its own in between.
 *
 * It owns its dialog, its step, its status line and the browser authorization it starts. The
 * renderer creates one and calls `sync()` whenever the configuration may have changed; the
 * wizard decides whether it should be showing and which step. What it needs from the renderer
 * comes in through the options; it also uses the shared modules it imports (dialogs, the page
 * starter in ui.js, connection helpers) and the Settings dialog's markup for its detour there.
 */
import log from './logger.js';
import { createActionButton, createTextElement } from './dom-elements.js';
import * as dialogs from './dialogs.js';
import { keepsSignInWithoutKeyring, offerToKeepSignInWithoutKeyring } from './keep-sign-in.js';
import * as ui from './ui.js';
import { formatNumber, getLocaleState, t } from './i18n.js';
import rtlLocales from '../packages/widget-renderer/src/rtl-locales.cjs';
import {
  isConfigured,
  isExpectedPairingFailure,
  normalizeBaseUrl,
  startHomeAssistantPairing,
} from './connection.js';
import {
  describeHomeAssistantOAuthFailure,
  renderConnectionStatus,
  setConnectionStatusBusy,
} from './connection-status.js';

const { isRtlLocale } = rtlLocales;

// How long the browser gets to open before the status line adds what to do if none appeared.
export const WIZARD_WAIT_NOTICE_DELAY_MS = 4000;

/**
 * @param {object} app What the wizard needs from the rest of the app.
 * @param {() => object} app.getConfig The current configuration.
 * @param {(config: object) => void} app.applyConfig Adopts the configuration a pairing saved.
 * @param {() => boolean} app.hasDashboardEntities Whether any page already has tiles.
 * @param {() => void} app.startConfiguredRuntime Starts the connected dashboard.
 * @param {() => (void | Promise<void>)} app.openSettings Opens Settings (the "Full settings"
 *   detour), settling once it has opened.
 * @param {() => (void | Promise<void>)} app.openTokenSettings Opens Settings on the access token
 *   field, settling once it has opened.
 * @param {() => Promise<void>} app.refreshLocale Reloads the interface language.
 * @param {() => void} app.renderCurrentMode Redraws the window in the new language.
 * @param {() => void} app.putWindowAway Puts the window away the way its title bar's minimize
 *   button does: into the tray where there is one, and the taskbar where there is not.
 * @param {() => (boolean | void)} [app.offerNextSteps] Called when the wizard shows for an
 *   install with no pages: a new one, which is owed the Next card once its first page is made.
 *   Returns false when the card will not show (it was dismissed here before).
 * @param {() => void} [app.onVisibilityChange] Called after the wizard shows or hides.
 * @param {number} [app.waitNoticeDelayMs] How long the browser gets to open before the status
 *   line adds what to do if none appeared.
 */
export function createFirstRunWizard({
  getConfig,
  applyConfig,
  hasDashboardEntities,
  startConfiguredRuntime,
  openSettings,
  openTokenSettings,
  refreshLocale,
  renderCurrentMode,
  putWindowAway,
  offerNextSteps = () => {},
  onVisibilityChange = () => {},
  waitNoticeDelayMs = WIZARD_WAIT_NOTICE_DELAY_MS,
}) {
  let wizard = null;
  // Whether the Next card follows this setup: it is where Hyprland's hotkey help is.
  let nextStepsOffered = false;
  let settingsObserver = null;
  // Watches Settings the person opened themselves, while the wizard waits for it to close.
  let ownSettingsObserver = null;
  // What the renderer last passed to sync(), for the sync that follows that close.
  let lastSyncOptions = {};
  // The "Full settings" detour, from the press of the button until Settings has closed.
  let settingsDetour = false;

  function setVisible(visible) {
    if (!wizard?.overlay) return;
    const wasVisible = wizard.visible;
    wizard.visible = !!visible;
    document.body.classList.toggle('first-run-active', !!visible);
    // The wizard is modal: keep Tab inside it instead of on the header buttons behind it. It starts
    // below the header, which keeps the window's own buttons and drag area working, so the overlay
    // is told where that ends. It asks for an answer, so nothing but its own buttons closes it:
    // a click beside the card does nothing, and Escape puts the window away with the wizard left
    // as it is. The title bar's buttons are outside the Tab loop, so without that the keyboard's
    // only way to put the window away would be Alt+F4 or Cmd+W.
    if (visible && !wasVisible) {
      const header = document.querySelector('.widget-header');
      if (header) {
        document.documentElement.style.setProperty(
          '--header-height',
          `${Math.ceil(header.getBoundingClientRect().bottom)}px`
        );
      }
      dialogs.openDialog(wizard.overlay, {
        display: null,
        labelledBy: 'first-run-title',
        describedBy: 'first-run-copy',
        initialFocus: false,
        dismiss: (reason, event) => {
          // Not a key still held from closing a dialog that was over the wizard: that Escape
          // was for the dialog, and the window going with it would look like a crash.
          if (reason === 'escape' && !event?.repeat) putWindowAway();
        },
        dismissOnBackdrop: false,
      });
    } else if (!visible && wasVisible) {
      void dialogs.closeDialog(wizard.overlay, { animate: false });
    } else {
      wizard.overlay.classList.toggle('hidden', !visible);
    }
    if (visible) focusStep();
    onVisibilityChange();
  }

  // Each step starts with focus on its URL field or heading, so keyboard and screen reader users
  // land on the new content rather than on whichever button changed the step.
  function focusStep() {
    if (!wizard?.visible) return;
    const target =
      wizard.step === 1 ? wizard.urlInput : wizard.content?.querySelector('.first-run-title');
    if (!target?.isConnected) return;
    if (target.tagName === 'H2') target.tabIndex = -1;
    target.focus();
  }

  function setStatus(message = '', type = '') {
    if (!wizard?.status) return;
    // Remembered so re-rendering a step can put it back. Authorization runs for minutes, and
    // the message is the only sign it is running at all.
    wizard.statusMessage = message;
    wizard.statusType = type;
    // 'pending' here always means waiting on Home Assistant authorization in the
    // browser, so it carries the same sweep indicator the settings panel uses.
    setConnectionStatusBusy(wizard.status, type === 'pending');
    renderConnectionStatus(wizard.status, message, type);
  }

  // Authorization keeps running while the user steps around the wizard, so leaving it has to
  // stop it. Otherwise the loopback listener stays open and the next attempt is refused as one
  // already in progress.
  async function cancelAuthorization() {
    if (!wizard?.finishInProgress) return;
    wizard.cancelRequested = true;
    try {
      await window.electronAPI?.cancelHomeAssistantOAuth?.();
    } catch (error) {
      log.warn('Failed to cancel Home Assistant authorization:', error);
    }
  }

  // What is wrong with an address the wizard cannot use: nothing typed, a scheme that is not web, or
  // something else (spaces, a missing host).
  function describeUrlProblem(rawUrl) {
    const typed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!typed) return t('Home Assistant URL cannot be empty');
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) && !/^https?:\/\//i.test(typed)) {
      return t('URL must start with http:// or https://');
    }
    return t('Enter a valid Home Assistant URL before connecting.');
  }

  function getTypedUrl() {
    return wizard?.urlInput?.value || getConfig()?.homeAssistant?.url || '';
  }

  // Whether this is Linux with no unlocked keyring, where neither a browser sign-in nor an access
  // token can be kept. Asked once, when the address step first opens and never on the welcome step
  // (the question can open a keyring unlock prompt): the answer cannot change until a restart.
  function hasNoKeyring() {
    wizard.keyringMissing ||= (async () => {
      // Only Linux can be without one, and elsewhere the question is not worth a keychain prompt.
      if (window.electronAPI?.platform !== 'linux') return false;
      try {
        const info = await window.electronAPI.getDesktopIntegration?.();
        return info?.secureStorageAvailable === false;
      } catch (error) {
        log.warn('Could not ask whether a system keyring is available:', error);
        return false;
      }
    })();
    return wizard.keyringMissing;
  }

  // Said on the address and authorize steps, before Connect, with what to install and the restart
  // that picks it up. Someone with no keyring installed cannot "start or unlock" one. It also
  // offers to stay signed in without one, behind a warning, and says so once that was chosen.
  async function renderKeyringNotice(content, stepIndex) {
    if (!(await hasNoKeyring())) return;
    if (wizard?.step !== stepIndex || content.querySelector('#first-run-keyring-notice')) return;
    const notice = document.createElement('div');
    notice.id = 'first-run-keyring-notice';
    notice.className = 'first-run-keyring-notice';
    // It arrives after the step has taken focus, so it is announced like the status line is, and
    // its buttons say what they are for to someone who reaches them by Tab.
    notice.setAttribute('role', 'status');
    fillKeyringNotice(notice);
    // On the authorize step, under the lead paragraph and above what Connect is about to do. On
    // the address step, under the field: in the smallest window the field stays in view and the
    // notice is what scrolls.
    if (stepIndex === 1) content.appendChild(notice);
    else content.querySelector('#first-run-copy')?.after(notice);
  }

  function fillKeyringNotice(notice) {
    const kept = keepsSignInWithoutKeyring(getConfig());
    const text = createTextElement(
      'p',
      '',
      kept
        ? t(
            'No unlocked system keyring was found. Your Home Assistant sign-in is saved on this computer without one. You can turn this off in Settings.'
          )
        : t(
            'No unlocked system keyring was found, so this computer cannot keep you signed in to Home Assistant. Install and start gnome-keyring or KWallet, then restart the widget.'
          )
    );
    text.id = 'first-run-keyring-text';
    notice.replaceChildren(text);
    if (kept) return;
    const actions = notice.appendChild(document.createElement('div'));
    actions.className = 'first-run-keyring-actions';
    const restart = actions.appendChild(
      createActionButton(t('Restart widget'), 'btn btn-secondary', async () => {
        try {
          await window.electronAPI.restartApp();
        } catch (error) {
          log.error('Failed to restart the widget from first-run setup:', error);
          setStatus(t('Could not restart the widget. Quit it and open it again.'), 'error');
        }
      })
    );
    restart.setAttribute('aria-describedby', text.id);
    const keep = actions.appendChild(
      createActionButton(t('Stay signed in without a keyring'), 'btn btn-secondary', async () => {
        // The button goes once the choice is made, so the keyboard moves on to Next.
        const result = await offerToKeepSignInWithoutKeyring({
          focusFallback: () => wizard?.nextButton,
        });
        if (!result) return;
        if (result.config) applyConfig(result.config);
        if (!result.success) {
          setStatus(
            result.error ||
              t('Settings could not be saved. No configuration changes were applied.'),
            'error'
          );
          return;
        }
        // The step may have been left, or drawn again, while the warning was up.
        if (!notice.isConnected) return;
        const hadFocus = notice.contains(document.activeElement);
        fillKeyringNotice(notice);
        if (hadFocus) wizard?.nextButton?.focus({ preventScroll: true });
      })
    );
    keep.id = 'first-run-keep-sign-in';
  }

  // The other way in, under the authorize step: a long-lived access token, for a browser that
  // cannot be used here. It names the page of this Home Assistant where one is made, as a link
  // and as text that can be typed into a browser on another device.
  function renderTokenRoute(content, address) {
    if (!address) return;
    const tokenPage = `${address}/profile/security`;
    const route = document.createElement('div');
    route.id = 'first-run-token-route';
    route.className = 'first-run-token-route';
    const line = document.createElement('p');
    const [before, after = ''] = t(
      "Can't use the browser? Use an access token instead: create one at {{address}}, then enter it in Settings.",
      { address: '\u0000' }
    ).split('\u0000');
    const link = document.createElement('a');
    link.href = tokenPage;
    const linkText = createTextElement('bdi', '', tokenPage);
    linkText.dir = 'ltr';
    link.appendChild(linkText);
    link.addEventListener('click', async (event) => {
      // The app's own window never navigates; the page opens in the browser.
      event.preventDefault();
      // A browser that will not open is why this route is here: the address is also in the line
      // as text, to type into a browser anywhere.
      try {
        const opened = await window.electronAPI.openExternal(tokenPage);
        if (opened?.success === false) throw new Error(opened.error || 'not opened');
      } catch (error) {
        log.warn('Could not open the Home Assistant access token page:', error);
      }
    });
    line.append(before, link, after);
    route.appendChild(line);
    route.appendChild(
      createActionButton(t('Enter an access token'), 'btn btn-secondary', openAccessTokenSettings)
    );
    content.appendChild(route);
  }

  // What the welcome step says about the desktop. It asks main only whether this is Hyprland's
  // desktop layer (get-desktop-info), never the fuller desktop integration, which asks safe storage
  // for its backend and so can open a keyring unlock prompt over the very first screen.
  async function renderDesktopNote(content) {
    try {
      const info = await window.electronAPI.getDesktopInfo?.();
      if (!info?.hyprland || !info.layerMode || wizard?.step !== 0 || !content.isConnected) return;
      const note = createTextElement(
        'p',
        'first-run-copy',
        // The help is on the Next card, which a setup that has pages, or put the card away, does
        // not get: that one is pointed at Settings.
        nextStepsOffered
          ? t(
              'On Hyprland the widget sits underneath normal windows. Once you are connected, it shows how to set a hotkey that brings it forward.'
            )
          : t(
              'On Hyprland the widget sits underneath normal windows. A popup hotkey, set in Settings > Hotkeys, brings it forward.'
            )
      );
      note.id = 'first-run-desktop-note';
      // A repeated render may finish its asynchronous lookup after a newer render.
      content.querySelector('#first-run-desktop-note')?.remove();
      content.appendChild(note);
    } catch (error) {
      log.warn('Could not load first-run desktop guidance:', error);
    }
  }

  // A system language the app has as a downloadable pack, not yet downloaded: Auto shows English
  // meanwhile, and the welcome step is the first thing anyone sees, so it offers the pack there.
  // Downloading it switches the wizard to that language at once.
  async function renderLanguageOffer(offer) {
    try {
      const { languageSetting, usingEnglishFallback, detectedLocale } = getLocaleState();
      if (languageSetting !== 'auto' || !usingEnglishFallback) return;
      const packs = await window.electronAPI.getLocalePacks?.();
      if (!Array.isArray(packs) || !offer.isConnected) return;
      const language = String(detectedLocale || '')
        .split('-')[0]
        .toLowerCase();
      const pack = packs.find(
        (entry) => !entry.installed && String(entry.locale || '').toLowerCase() === language
      );
      if (!pack) return;
      const name = pack.displayName || pack.englishName || pack.locale;
      // The manifest carries the offer in the language it offers, for the person it is for: someone
      // whose system is in Arabic may not read "is available in". The whole offer is then in that
      // language and its direction, inside a wizard that is still in English.
      const ownWords = pack.offer?.text && pack.offer?.action ? pack.offer : null;
      const line = createTextElement('p', 'first-run-copy', ownWords?.text || '');
      line.id = 'first-run-language-offer-text';
      if (ownWords) {
        offer.lang = pack.locale;
        offer.dir = isRtlLocale(pack.locale) ? 'rtl' : 'ltr';
      } else {
        // An older manifest: the app's own sentence, with the language's name in its own words,
        // which is how someone who reads it will recognise it. The name is set apart in its own
        // language and direction, so a right-to-left name does not pull the sentence's full stop
        // to its side and a screen reader says it in that language's voice.
        const [before, after = ''] = t('HA Desktop Widget is available in {{language}}.', {
          language: '\u0000',
        }).split('\u0000');
        const languageName = createTextElement('bdi', '', name);
        languageName.lang = pack.locale;
        line.append(before, languageName, after);
      }
      offer.appendChild(line);
      const label = ownWords?.action || t('Download');
      const download = createActionButton(label, 'btn btn-secondary btn-sm', async () => {
        download.disabled = true;
        download.setAttribute('aria-busy', 'true');
        try {
          await window.electronAPI.downloadLocalePack(pack.locale);
          await refreshLocale();
          renderCurrentMode();
          renderStep();
        } catch (error) {
          log.warn('Could not download the system language pack:', error);
          if (!download.isConnected) return;
          download.disabled = false;
          download.setAttribute('aria-busy', 'false');
          setStatus(t('Failed to download language pack'), 'error');
        }
      });
      // In its own words the button is one word of that language, and the sentence beside it is
      // what says which language and of what.
      if (ownWords) {
        download.setAttribute('aria-describedby', line.id);
      } else {
        download.setAttribute('aria-label', t('Download {{language}}', { language: name }));
      }
      offer.appendChild(download);
      offer.hidden = false;
    } catch (error) {
      log.warn('Could not offer the system language at first run:', error);
    }
  }

  // Scans the local network for Home Assistant instances so a new user can pick their server
  // without typing or guessing whether :8123 is needed.
  function renderLocalDiscovery(content, input) {
    if (typeof window.electronAPI?.discoverHomeAssistant !== 'function') return;
    const section = document.createElement('div');
    section.id = 'first-run-discovery';
    section.className = 'first-run-discovery';
    const header = document.createElement('div');
    header.className = 'first-run-discovery-header';
    const label = createTextElement('span', '', t('Scanning local network...'));
    const rescanButton = createActionButton(t('Scan again'), 'btn btn-secondary btn-sm', () => {
      void runScan();
    });
    rescanButton.hidden = true;
    header.append(label, rescanButton);

    const list = document.createElement('div');
    list.className = 'first-run-discovery-list';
    section.append(header, list);
    content.appendChild(section);

    let scanToken = 0;
    async function runScan() {
      const token = ++scanToken;
      label.textContent = t('Scanning local network...');
      rescanButton.hidden = true;
      list.replaceChildren();
      try {
        const result = await window.electronAPI.discoverHomeAssistant();
        if (token !== scanToken || !section.isConnected) return;
        const servers = Array.isArray(result?.servers) ? result.servers : [];
        rescanButton.hidden = false;
        if (!servers.length) {
          label.textContent = t('No local Home Assistant servers found.');
          return;
        }
        label.textContent = t('Found on your local network:');
        servers.forEach((server) => {
          const item = document.createElement('button');
          item.type = 'button';
          item.className = 'first-run-discovery-item';
          const nameEl = createTextElement('span', '', server.name || 'Home Assistant');
          const urlEl = createTextElement('bdi', 'first-run-discovery-url', server.url);
          urlEl.dir = 'ltr';
          item.append(nameEl, urlEl);
          item.addEventListener('click', () => {
            input.value = server.url;
            wizard.urlInput = input;
            setStatus('', '');
            input.focus();
          });
          list.appendChild(item);
        });
      } catch (error) {
        log.warn('Local Home Assistant discovery failed:', error);
        if (token !== scanToken || !section.isConnected) return;
        label.textContent = t('No local Home Assistant servers found.');
        rescanButton.hidden = false;
      }
    }

    void runScan();
  }

  // The wizard's heading and lead paragraph name and describe its dialog. They are rebuilt for every
  // step, so only one carries each id at a time.
  function createStepText(tagName, className, id, text) {
    const element = createTextElement(tagName, className, text);
    element.id = id;
    return element;
  }

  // Back moves between steps, so the first step has none to offer. While authorization waits in
  // the browser the same button is the way out of it, and looks like every other Cancel.
  function syncBackButton() {
    const backButton = wizard?.backButton;
    if (!backButton) return;
    const cancels = !!wizard.finishInProgress;
    backButton.hidden = wizard.step === 0;
    backButton.textContent = cancels ? t('Cancel') : t('Back');
    backButton.classList.toggle('btn-neutral', cancels);
  }

  function renderStep() {
    if (!wizard?.content) return;
    const stepIndex = wizard.step;
    const content = wizard.content;
    content.textContent = '';
    // Changing step must not wipe a pairing that is still running: pressing Back mid-authorization
    // used to clear the only explanation for the disabled button, leaving it looking broken.
    if (wizard.finishInProgress) {
      setStatus(wizard.statusMessage, wizard.statusType);
    } else {
      setStatus('', '');
    }

    const stepLabel = createTextElement(
      'div',
      'first-run-step-label',
      t('Step {{current}} of {{total}}', {
        current: formatNumber(stepIndex + 1),
        total: formatNumber(3),
      })
    );
    content.appendChild(stepLabel);

    if (stepIndex === 0) {
      content.appendChild(
        createStepText(
          'h2',
          'first-run-title',
          'first-run-title',
          t('Welcome to HA Desktop Widget')
        )
      );
      content.appendChild(
        createStepText(
          'p',
          'first-run-copy',
          'first-run-copy',
          t(
            'Connect your Home Assistant server to start building a compact control panel for your desktop.'
          )
        )
      );
      // Filled in once the pack list is in; placed now so it always sits under the welcome text.
      const languageOffer = document.createElement('div');
      languageOffer.id = 'first-run-language-offer';
      languageOffer.hidden = true;
      content.appendChild(languageOffer);
      void renderLanguageOffer(languageOffer);
      void renderDesktopNote(content);
    } else if (stepIndex === 1) {
      content.appendChild(
        createStepText(
          'h2',
          'first-run-title',
          'first-run-title',
          t('Enter your Home Assistant URL')
        )
      );
      content.appendChild(
        createStepText(
          'p',
          'first-run-copy',
          'first-run-copy',
          t('Use the address you normally open in your browser.')
        )
      );
      const label = createTextElement('label', 'first-run-label', t('Home Assistant URL'));
      label.setAttribute('for', 'first-run-ha-url');
      const input = document.createElement('input');
      input.id = 'first-run-ha-url';
      input.type = 'text';
      input.placeholder = t('http://homeassistant.local');
      input.setAttribute('spellcheck', 'false');
      input.setAttribute('autocapitalize', 'off');
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('inputmode', 'url');
      input.value =
        wizard.urlInput?.value || normalizeBaseUrl(getConfig()?.homeAssistant?.url) || '';
      input.addEventListener('input', () => {
        wizard.urlInput = input;
      });
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
        wizard.nextButton?.click();
      });
      wizard.urlInput = input;
      content.appendChild(label);
      content.appendChild(input);
      renderLocalDiscovery(content, input);
      void renderKeyringNotice(content, 1);
    } else {
      content.appendChild(
        createStepText('h2', 'first-run-title', 'first-run-title', t('Authorize in Home Assistant'))
      );
      content.appendChild(
        createStepText(
          'p',
          'first-run-copy',
          'first-run-copy',
          t(
            'Choose Connect to open Home Assistant in your browser. Sign in and approve HA Desktop Widget, which Home Assistant lists as http://127.0.0.1, then come back here.'
          )
        )
      );
      const authorizeUrl = wizard.resolvedUrl;
      if (authorizeUrl) {
        const urlLine = createTextElement('p', 'first-run-url', '');
        const urlText = createTextElement('bdi', '', authorizeUrl);
        urlText.dir = 'ltr';
        urlLine.appendChild(urlText);
        content.appendChild(urlLine);
      }
      content.appendChild(
        createTextElement(
          'p',
          'first-run-security-note',
          t(
            'Your password never enters this app. Authorization can be revoked from Home Assistant.'
          )
        )
      );
      renderTokenRoute(content, authorizeUrl);
      void renderKeyringNotice(content, 2);
    }

    syncBackButton();
    // Set on every render: the welcome step can change the language under it.
    wizard.skipButton.textContent = t('Full settings');
    if (wizard.nextButton) {
      wizard.nextButton.textContent = stepIndex === 2 ? t('Connect') : t('Next');
      // Derived from the pairing rather than left wherever the last run put it, so a step change
      // can always recover the button instead of stranding it disabled.
      wizard.nextButton.disabled = !!wizard.finishInProgress;
      wizard.nextButton.setAttribute('aria-busy', wizard.finishInProgress ? 'true' : 'false');
    }
    // Every config broadcast draws the step again (the system switching to dark, a display
    // change), which emptied it: the status went on pointing at "Open again" and "Copy link",
    // and they were gone. They belong to the step with the access-token route.
    if (
      wizard.finishInProgress &&
      wizard.browserHelpUrl &&
      content.querySelector('#first-run-token-route')
    ) {
      showBrowserHelp(wizard.browserHelpUrl);
    }
    focusStep();
  }

  // Open again and Copy link, offered under the authorize step once the browser should have
  // opened: for a browser that never appeared, or a sign-in to finish in another one.
  function showBrowserHelp(authorizationUrl) {
    if (!wizard?.content || !authorizationUrl) return;
    hideBrowserHelp();
    // Kept, so that a step drawn again while the sign-in still waits gets the two buttons back
    // (see renderStep).
    wizard.browserHelpUrl = authorizationUrl;
    const help = document.createElement('div');
    help.className = 'first-run-browser-help';
    help.append(
      createActionButton(t('Open again'), 'btn btn-secondary', async () => {
        let reopened = false;
        try {
          reopened = (await window.electronAPI.reopenHomeAssistantOAuth())?.success === true;
        } catch (error) {
          log.warn('Could not open the Home Assistant sign-in again:', error);
        }
        if (!reopened) {
          setStatus(
            t('Could not open the browser. Copy the link into a browser instead.'),
            'pending'
          );
        }
      }),
      createActionButton(t('Copy link'), 'btn btn-secondary', async () => {
        try {
          await window.electronAPI.writeClipboardText(authorizationUrl);
          setStatus(t('Link copied. Paste it into your browser.'), 'pending');
        } catch (error) {
          log.warn('Could not copy the Home Assistant sign-in link:', error);
          setStatus(t('Could not copy the link.'), 'pending');
        }
      })
    );
    // Above the access-token route: these two belong to the browser sign-in the step is about.
    wizard.content.insertBefore(help, wizard.content.querySelector('#first-run-token-route'));
  }

  function hideBrowserHelp() {
    if (wizard) wizard.browserHelpUrl = '';
    wizard?.content?.querySelector('.first-run-browser-help')?.remove();
  }

  async function finishConnecting() {
    if (!wizard || wizard.finishInProgress) return;
    wizard.finishInProgress = true;
    syncBackButton();
    if (wizard.nextButton) {
      wizard.nextButton.disabled = true;
      wizard.nextButton.setAttribute('aria-busy', 'true');
    }
    let waitNoticeTimer = null;
    let stopProgress = null;

    try {
      // Inside the try: a throw here used to skip the finally, stranding the button disabled and
      // finishInProgress set, which the guard above then turned into a wizard that ignored every
      // click until the app was restarted.
      const normalizedUrl = normalizeBaseUrl(getTypedUrl());
      if (!normalizedUrl) {
        setStatus(describeUrlProblem(getTypedUrl()), 'error');
        return;
      }
      // Each stage says only what has happened: the address is checked before any browser opens,
      // and approval is waited for only once the browser was asked to open.
      setStatus(t('Checking the address...'), 'pending');
      stopProgress = window.electronAPI?.onHomeAssistantOAuthProgress?.((progress) => {
        if (!wizard?.finishInProgress || wizard.cancelRequested) return;
        if (progress?.stage === 'waiting-for-approval') {
          setStatus(t('Waiting for you to approve in your browser...'), 'pending');
          // Approval can take as long as the pairing is allowed. Once the browser has had time to
          // open, offer it again, or its address to paste into one.
          window.clearTimeout(waitNoticeTimer);
          waitNoticeTimer = window.setTimeout(
            () => {
              if (!wizard?.finishInProgress || wizard.cancelRequested) return;
              setStatus(
                t(
                  'Waiting for you to approve HA Desktop Widget in your browser. If it did not open, open it again or copy the link into a browser.'
                ),
                'pending'
              );
              showBrowserHelp(String(progress.authorizationUrl || ''));
              // No browser could be opened at all: offer the link straight away.
            },
            progress.browserFailed ? 0 : waitNoticeDelayMs
          );
        } else if (progress?.stage === 'finishing') {
          window.clearTimeout(waitNoticeTimer);
          hideBrowserHelp();
          setStatus(t('Finishing sign-in...'), 'pending');
        }
      });
      const result = await startHomeAssistantPairing(window.electronAPI, normalizedUrl);
      if (!result?.config) throw new Error(t('Home Assistant did not return a saved connection.'));
      applyConfig(result.config);
      // Reconnecting an existing setup: its pages are already there, so there is nothing to choose.
      const firstPageToMake = !hasDashboardEntities();
      setStatus('', '');
      setVisible(false);
      startConfiguredRuntime();
      // A new install goes straight on to its first page: the Starter, with no step in between
      // to press Next on. It waits for the connection that has just been started.
      if (firstPageToMake) ui.showAddPageModal({ starter: true, firstRun: true });
    } catch (error) {
      // The user asked for this one by leaving the step, so reporting it back as a failure would
      // be reporting their own action to them.
      if (wizard?.cancelRequested) {
        setStatus('', '');
      } else {
        const message = describeHomeAssistantOAuthFailure(error);
        log[isExpectedPairingFailure(error) ? 'warn' : 'error'](
          'Failed to finish first-run setup:',
          error
        );
        setStatus(message, 'error');
        // The wizard is up and says the same thing in its status line; a toast would say it twice.
        if (!wizard?.visible) dialogs.showToast(message, 'error', 6000);
      }
    } finally {
      window.clearTimeout(waitNoticeTimer);
      if (typeof stopProgress === 'function') stopProgress();
      hideBrowserHelp();
      if (wizard) {
        wizard.finishInProgress = false;
        wizard.cancelRequested = false;
        syncBackButton();
        if (wizard.nextButton) {
          wizard.nextButton.disabled = false;
          wizard.nextButton.setAttribute('aria-busy', 'false');
          // Disabling the button while connecting dropped focus to <body>; give it back.
          if (wizard.visible && document.activeElement === document.body) {
            wizard.nextButton.focus();
          }
        }
      }
    }
  }

  function showAgainAfterSettingsClose() {
    if (!settingsObserver) return;
    const modal = document.getElementById('settings-modal');
    if (!modal || !modal.classList.contains('hidden')) return;
    settingsObserver.disconnect();
    settingsObserver = null;
    settingsDetour = false;
    if (!isConfigured(getConfig())) {
      setVisible(true);
      return;
    }
    // The connection was made in Settings (an access token, or Connect there): a new install
    // goes on to its first page from there as it does from the browser.
    if (!hasDashboardEntities()) ui.showAddPageModal({ starter: true, firstRun: true });
  }

  // Brings the wizard back once Settings closes (see showAgainAfterSettingsClose).
  function watchSettingsClose() {
    const modal = document.getElementById('settings-modal');
    if (!modal || settingsObserver) return;
    settingsObserver = new MutationObserver(showAgainAfterSettingsClose);
    settingsObserver.observe(modal, {
      attributes: true,
      attributeFilter: ['class', 'style'],
    });
  }

  // Settings > Disconnect leaves the app with no connection while Settings is still on screen.
  // The wizard would open over it; it waits for Settings to close and looks again then.
  function syncOnceOwnSettingsCloses(modal) {
    if (ownSettingsObserver) return;
    ownSettingsObserver = new MutationObserver(() => {
      if (!modal.classList.contains('hidden')) return;
      ownSettingsObserver.disconnect();
      ownSettingsObserver = null;
      sync(lastSyncOptions);
    });
    ownSettingsObserver.observe(modal, { attributes: true, attributeFilter: ['class'] });
  }

  // Enter an access token, from the authorize step: Settings on the token field, with the address
  // already typed here, then back to the wizard if Settings closes with no connection, or on to
  // the Starter if it closes with one.
  async function openAccessTokenSettings() {
    // A pairing left waiting in the browser would otherwise capture the next Connect in Settings.
    void cancelAuthorization();
    const wizardUrl = normalizeBaseUrl(getTypedUrl());
    setVisible(false);
    watchSettingsClose();
    await openTokenSettings();
    const settingsUrl = document.getElementById('ha-url');
    if (settingsUrl && !settingsUrl.value && wizardUrl) settingsUrl.value = wizardUrl;
    // Settings that never opened would leave neither it nor the wizard showing.
    showAgainAfterSettingsClose();
  }

  function skipToSettings() {
    // A pairing left waiting in the browser would otherwise capture the next Connect in Settings.
    void cancelAuthorization();
    const wizardUrl = normalizeBaseUrl(getTypedUrl());
    settingsDetour = true;
    setVisible(false);
    openSettings();
    const settingsUrl = document.getElementById('ha-url');
    if (settingsUrl && !settingsUrl.value && wizardUrl) settingsUrl.value = wizardUrl;
    watchSettingsClose();
    // No Settings dialog to wait for: there is no detour to come back from.
    if (!settingsObserver) settingsDetour = false;
  }

  function ensureDom() {
    if (wizard?.overlay) return wizard;

    const overlay = document.createElement('div');
    overlay.id = 'first-run-onboarding';
    overlay.className = 'first-run-onboarding hidden';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    const panel = document.createElement('div');
    panel.className = 'first-run-panel';

    const content = document.createElement('div');
    content.className = 'first-run-content';

    const status = document.createElement('div');
    status.className = 'first-run-status connection-status-empty';
    status.setAttribute('role', 'status');

    const actions = document.createElement('div');
    actions.className = 'first-run-actions';

    const skipButton = createActionButton(t('Full settings'), 'btn btn-secondary', skipToSettings);
    const backButton = createActionButton(t('Back'), 'btn btn-secondary', async () => {
      // While authorization waits this is Cancel: it stops the wait and stays on the step, ready to
      // connect again. Otherwise it goes back one step.
      const cancelling = wizard.finishInProgress;
      await cancelAuthorization();
      if (!cancelling) wizard.step = Math.max(0, wizard.step - 1);
      renderStep();
    });
    const nextButton = createActionButton(t('Next'), 'btn btn-primary', async () => {
      if (wizard.step === 2) {
        await finishConnecting();
        return;
      }
      if (wizard.step === 1) {
        const resolvedUrl = normalizeBaseUrl(getTypedUrl());
        if (!resolvedUrl) {
          setStatus(describeUrlProblem(getTypedUrl()), 'error');
          wizard.urlInput?.focus();
          return;
        }
        // What the next step says it will open: a bare "ha.local" has gained its scheme by now.
        wizard.resolvedUrl = resolvedUrl;
      }
      wizard.step = Math.min(2, wizard.step + 1);
      renderStep();
    });

    // Back and Next (Connect) step through the wizard and wrap together, under Full settings: in the
    // smallest window the German labels wrapped Connect alone onto a row of its own, away from Back.
    const stepActions = document.createElement('div');
    stepActions.className = 'first-run-step-actions';
    stepActions.append(backButton, nextButton);
    actions.append(skipButton, stepActions);
    panel.appendChild(content);
    panel.appendChild(status);
    panel.appendChild(actions);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    wizard = {
      overlay,
      content,
      status,
      actions,
      skipButton,
      backButton,
      nextButton,
      step: 0,
      visible: false,
      finishInProgress: false,
      cancelRequested: false,
      statusMessage: '',
      statusType: '',
      urlInput: null,
      resolvedUrl: '',
      keyringMissing: null,
    };
    renderStep();
    return wizard;
  }

  /**
   * Shows or hides the wizard to match the current configuration.
   * @param {object} [options]
   * @param {boolean} [options.blocked] The renderer's own reasons to stay away: a desktop pin
   *   window, saved credentials still unlocking, a saved token that needs entering again.
   * @returns {boolean} Whether the wizard is showing.
   */
  function sync({ blocked = false } = {}) {
    lastSyncOptions = { blocked };
    const config = getConfig();
    const oauthStatus = config?.homeAssistant?.oauthStatus;
    // An expired authorization belongs to an existing setup: the main window explains it and
    // offers to reconnect instead of starting onboarding over.
    const oauthRestorePending =
      config?.homeAssistant?.authMethod === 'oauth' &&
      ['restoring', 'offline', 'reauth_required'].includes(oauthStatus);
    if (blocked || isConfigured(config) || oauthRestorePending) {
      setVisible(false);
      return false;
    }
    // Settings can persist preferences before the connection is configured. Keep that
    // detour open and preserve the wizard draft until Settings actually closes.
    if (settingsObserver) return false;
    // Settings the person opened themselves, not as a detour from here.
    const settings = document.getElementById('settings-modal');
    if (settings && !settings.classList.contains('hidden')) {
      syncOnceOwnSettingsCloses(settings);
      return false;
    }
    ensureDom();
    // Every config broadcast re-checks onboarding; only a fresh showing starts at the first step.
    if (!wizard.visible) {
      wizard.step = 0;
      nextStepsOffered = !hasDashboardEntities() && offerNextSteps() !== false;
    }
    renderStep();
    setVisible(true);
    return true;
  }

  return {
    sync,
    /** Whether the wizard is showing. */
    get visible() {
      return !!wizard?.visible;
    },
    /** Whether the wizard is waiting behind its "Full settings" detour, to come back after. */
    get inSettingsDetour() {
      return settingsDetour;
    },
    /** The step showing, from 0 (welcome) to 2 (authorize); 0 before it has ever shown. */
    get step() {
      return wizard?.step ?? 0;
    },
    /** What the status line says, and its kind ('error', 'pending', or '' for nothing). */
    get status() {
      return { message: wizard?.statusMessage || '', type: wizard?.statusType || '' };
    },
  };
}
