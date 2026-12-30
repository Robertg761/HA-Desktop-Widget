/** Capture the popup shortcut and display desktop integration capabilities. */
import state from '../state.js';
import configStore from '../config-store.js';
import log from '../logger.js';
import { copyTextToClipboard } from '../ui-utils.js';
import { disableControlsKeepingFocus, showToast } from '../dialogs.js';
import {
  describeHotkeyFailure,
  describeRecording,
  flashHotkeyRow,
  formatHotkey,
  recordKeyEvent,
  startHotkeyRecording,
} from '../hotkeys.js';
import * as utils from '../utils.js';
import { setTextWithCodeSpans, t } from '../i18n.js';
import { formatClockDateTime } from '../format.js';
import { isSettingsModalOpen } from './session.js';

// Popup Hotkey Management
let isCapturingPopupHotkey = false;

// The running popup hotkey recording (from startHotkeyRecording), ended once when it stops.
let popupHotkeyRecording = null;

let popupHotkeyAvailable = null;

// What the main process last said about this desktop (Hyprland, desktop-layer mode), for the notes
// that depend on it.
let desktopIntegrationInfo = null;

// The notes under the popup and entity hotkeys say changes apply at once. On Hyprland a shortcut
// is only a name that Hyprland has to be told to run, so they point at the bindings panel instead.
function renderHotkeyImmediateNotes() {
  const onHyprland = desktopIntegrationInfo?.hyprland === true;
  const notes = [
    ['popup-hotkey-immediate-note', 'Popup hotkey changes take effect immediately.'],
    ['entity-hotkey-immediate-note', 'Entity hotkey changes take effect immediately.'],
  ];
  for (const [id, immediate] of notes) {
    const note = document.getElementById(id);
    if (note) {
      note.textContent = onHyprland
        ? t('After setting a hotkey, copy its binding from the Hyprland shortcuts panel above.')
        : t(immediate);
    }
  }
}

// A desktop layer sits under every window, so a key to bring it forward matters on any
// compositor; only Hyprland can list the binds, the others get the command to bind. That command
// depends on how the widget was installed (main works it out), so the note names this one.
function renderLayerModeGuidance() {
  const layerMode = desktopIntegrationInfo?.layerMode === true;
  const onHyprland = desktopIntegrationInfo?.hyprland === true;
  const layerNote = document.getElementById('desktop-integration-layer-note');
  if (layerNote) layerNote.hidden = !layerMode;
  const toggleNote = document.getElementById('layer-toggle-note');
  if (!toggleNote) return;
  const copyButton = document.getElementById('layer-toggle-copy');
  const command = desktopIntegrationInfo?.toggleCommand;
  toggleNote.hidden = !(layerMode && !onHyprland && typeof command === 'string' && command);
  if (copyButton) {
    copyButton.hidden = toggleNote.hidden;
    copyButton.onclick = () => copyLayerToggleCommand(toggleNote, command);
  }
  if (toggleNote.hidden) return;
  // JS owns this note, so it has no data-i18n-html: the page's translation pass, which runs again
  // on every config change, would rebuild the command as one run of text without its word boxes.
  // A language change reaches it through relocalizeOpenSettings, which renders it again.
  setTextWithCodeSpans(
    toggleNote,
    t(
      'Bind a key in your window manager to run <code>{{command}}</code>, which shows or hides the widget.',
      { command }
    )
  );
  boxLayerToggleCommandWords(toggleNote.querySelector('code'));
}

// The command runs on with the sentence in boxes, so it wraps only between them and never at a
// hyphen inside a word ('ha-desktop-widget', '--toggle'). As one box it took a line of its own,
// and once a long path wrapped the box was as wide as the line: the comma after it sat at the far
// end, away from '--toggle'. So a path, which can be longer than the line, is a box to each word.
// A command on PATH ('ha-desktop-widget --toggle') is short and stays one box, which moves to the
// next line whole rather than leave '--toggle' to start a line like a second command. The text,
// and so what a selection copies, stays the command.
function boxLayerToggleCommandWords(code) {
  if (!code) return;
  const command = code.textContent;
  const boxes = (command.includes('/') ? command.split(' ') : [command]).map((word) => {
    const box = document.createElement('span');
    box.textContent = word;
    return box;
  });
  code.replaceChildren(...boxes.flatMap((box, index) => (index ? [' ', box] : [box])));
}

// A click selects the command, but it takes no focus, so from the keyboard it could not be copied
// at all, and Sway, niri and river, where this note shows, are driven from the keyboard. The Copy
// button under the note copies it whole.
async function copyLayerToggleCommand(toggleNote, command) {
  if (await copyTextToClipboard(command)) {
    showToast(t('Command copied'), 'success');
    return;
  }
  // Selected, the command is one Ctrl+C away.
  const code = toggleNote.querySelector('code');
  if (code) window.getSelection()?.selectAllChildren(code);
  showToast(t('Select and copy the command manually.'), 'info');
}

// "Frosted glass" blurs the window on Windows and macOS. On Linux Chromium cannot see what is behind
// a window, so it only tints it, and a compositor that blurs on its own (Hyprland, with the toggle
// below) does the rest.
function renderFrostedGlassHelp(blurActive = false) {
  const help = document.getElementById('frosted-glass-help');
  if (!help) return;
  const tintOnly = window.electronAPI?.platform === 'linux' && !blurActive;
  help.textContent = tintOnly
    ? t('Tints the window so it stays readable while transparent. Blur depends on your desktop.')
    : t("Blurs what's behind the widget to keep it readable while transparent.");
}

// The popup hotkey card's labels depend on the platform's shortcut backend, and on whether there is
// one at all: with no way to register a global shortcut the card says so, in place of help about a
// feature that does nothing here.
function renderPopupHotkeyModeText() {
  const usesLinuxShortcutBackend = window.electronAPI?.platform === 'linux';
  const modeLabel = document.getElementById('popup-hotkey-mode-label');
  const helpText = document.getElementById('popup-hotkey-help-text');
  const platformNotice = document.getElementById('popup-hotkey-platform-notice');
  // Hold-to-show and hide-on-release need key-release events, which the desktop shortcut service
  // does not send. The row is not shown disabled with nothing to say why; the notice above says it.
  const hideOnReleaseRow = document
    .getElementById('popup-hotkey-hide-on-release')
    ?.closest('.form-group');
  if (hideOnReleaseRow) hideOnReleaseRow.hidden = usesLinuxShortcutBackend;
  const toggleHelp = document.getElementById('popup-hotkey-toggle-mode-help');
  if (toggleHelp) {
    toggleHelp.textContent = usesLinuxShortcutBackend
      ? t('Press once to show the window and again to hide it.')
      : t('Press once to show the window and again to hide it, instead of holding.');
  }
  renderHotkeyImmediateNotes();
  if (modeLabel) modeLabel.textContent = t('Popup hotkey');
  if (popupHotkeyAvailable === false) {
    if (helpText) helpText.hidden = true;
    if (platformNotice) {
      platformNotice.hidden = false;
      platformNotice.textContent = t('Popup hotkey feature is not available on this platform.');
    }
    return;
  }
  if (helpText) {
    helpText.hidden = false;
    helpText.textContent = usesLinuxShortcutBackend
      ? t('Configure a global hotkey that brings the window to front when pressed.')
      : t(
          'Configure a global hotkey that brings the widget to the front while you hold it down. When you let go, it goes back behind other windows.'
        );
  }
  if (platformNotice) {
    platformNotice.hidden = !usesLinuxShortcutBackend;
    platformNotice.textContent = usesLinuxShortcutBackend
      ? t(
          'Hold-to-show and hide-on-release are unavailable on Linux; press-to-toggle remains supported.'
        )
      : '';
  }
}

// Labels, placeholders and notices of the popup hotkey card in the active language, without
// touching the recorded hotkey or an in-progress capture.
function relocalizePopupHotkeyText() {
  renderPopupHotkeyModeText();
  const input = document.getElementById('popup-hotkey-input');
  const setBtn = document.getElementById('popup-hotkey-set-btn');
  if (setBtn) setBtn.textContent = isCapturingPopupHotkey ? t('Stop recording') : t('Set hotkey');
  if (input) {
    if (isCapturingPopupHotkey) {
      input.value = t('Press keys... (Esc to cancel)');
    } else if (popupHotkeyAvailable === false) {
      input.placeholder = t('Not available on this platform');
    } else {
      input.placeholder = formatHotkey(state.CONFIG?.popupHotkey) || t('Not set');
    }
  }
}

async function initializePopupHotkey() {
  try {
    // Check if popup hotkey feature is available
    const isAvailable = await window.electronAPI.isPopupHotkeyAvailable();
    const usesLinuxShortcutBackend = window.electronAPI.platform === 'linux';

    const input = document.getElementById('popup-hotkey-input');
    const setBtn = document.getElementById('popup-hotkey-set-btn');
    const clearBtn = document.getElementById('popup-hotkey-clear-btn');
    await refreshDesktopIntegration();

    if (!input || !setBtn || !clearBtn) return;
    const currentHotkey = state.CONFIG.popupHotkey || '';
    // JS owns this label (it reads Cancel while capturing), so it is set here, not by data-i18n.
    if (!isCapturingPopupHotkey) setBtn.textContent = t('Set hotkey');

    if (isAvailable) {
      input.disabled = false;
      input.value = formatHotkey(currentHotkey);
      input.placeholder = formatHotkey(currentHotkey) || t('Not set');
      setBtn.disabled = false;
      // Clear and the suggestions come back too, as they were switched off when the service was
      // not there; a recording that is still going keeps them off.
      setPopupHotkeyControlsRecording(isCapturingPopupHotkey);
      clearBtn.style.display = currentHotkey ? 'inline-block' : 'none';
    }

    popupHotkeyAvailable = isAvailable;
    renderPopupHotkeyModeText();

    // Without a global shortcut service the card is read-only: the field, the recorder, the
    // suggestions and both switches go off together, and the card's notice says why.
    if (!isAvailable) {
      input.disabled = true;
      input.value = '';
      input.placeholder = t('Not available on this platform');
      setBtn.disabled = true;
      clearBtn.disabled = true;
      clearBtn.style.display = 'none';
      document.querySelectorAll('.preset-hotkey-btn').forEach((chip) => {
        chip.disabled = true;
      });
      for (const id of ['popup-hotkey-toggle-mode', 'popup-hotkey-hide-on-release']) {
        const checkbox = document.getElementById(id);
        if (checkbox) checkbox.disabled = true;
        document.getElementById(`${id}-label`)?.classList.add('disabled');
      }
      return;
    }

    // Load current popup hotkey
    if (currentHotkey) {
      input.value = formatHotkey(currentHotkey);
      input.placeholder = formatHotkey(currentHotkey);
      clearBtn.style.display = 'inline-block';
    }

    // Initialize "Toggle mode" checkbox and "Hide on release" checkbox with mutual exclusivity
    const toggleModeCheckbox = document.getElementById('popup-hotkey-toggle-mode');
    const toggleModeLabel = document.getElementById('popup-hotkey-toggle-mode-label');
    const hideOnReleaseCheckbox = document.getElementById('popup-hotkey-hide-on-release');
    const hideOnReleaseLabel = document.getElementById('popup-hotkey-hide-on-release-label');

    // Helper function to update disabled states
    const updateMutualExclusivity = () => {
      if (toggleModeCheckbox && hideOnReleaseCheckbox) {
        if (usesLinuxShortcutBackend) {
          hideOnReleaseCheckbox.disabled = true;
          if (hideOnReleaseLabel) hideOnReleaseLabel.classList.add('disabled');
          toggleModeCheckbox.disabled = false;
          if (toggleModeLabel) toggleModeLabel.classList.remove('disabled');
          return;
        }

        // When toggle mode is enabled, disable hide-on-release
        hideOnReleaseCheckbox.disabled = toggleModeCheckbox.checked;
        if (hideOnReleaseLabel) {
          hideOnReleaseLabel.classList.toggle('disabled', toggleModeCheckbox.checked);
        }

        // When hide-on-release is enabled, disable toggle mode
        toggleModeCheckbox.disabled = hideOnReleaseCheckbox.checked;
        if (toggleModeLabel) {
          toggleModeLabel.classList.toggle('disabled', hideOnReleaseCheckbox.checked);
        }
      }
    };

    if (toggleModeCheckbox) {
      toggleModeCheckbox.checked = !!state.CONFIG.popupHotkeyToggleMode;

      toggleModeCheckbox.onchange = async () => {
        const previousValue = !!state.CONFIG.popupHotkeyToggleMode;
        const requestedValue = !!toggleModeCheckbox.checked;
        const reenable = disableControlsKeepingFocus([toggleModeCheckbox]);

        try {
          // Registering the hotkey again puts the new mode in force; if it cannot, the saved
          // mode goes back too.
          await configStore.update(
            (config) => {
              config.popupHotkeyToggleMode = requestedValue;
            },
            {
              apply: async (config) => {
                if (!config.popupHotkey) return;
                const registrationResult = await window.electronAPI.registerPopupHotkey(
                  config.popupHotkey
                );
                if (registrationResult?.success !== true) {
                  throw new Error(
                    registrationResult?.error || t('Failed to apply popup hotkey mode')
                  );
                }
              },
            }
          );
          toggleModeCheckbox.checked = requestedValue;
          // showToast already imported at top
          showToast(
            requestedValue
              ? t('Toggle mode enabled: tap to show/hide')
              : usesLinuxShortcutBackend
                ? t('Press mode enabled: press to bring the window to front')
                : t('Hold mode enabled: hold to show, release to restore'),
            'success',
            2000
          );
        } catch (error) {
          log.error('Failed to save popup hotkey toggle mode setting:', error);
          if (error?.rollbackError) {
            log.error('Failed to restore popup hotkey toggle mode:', error.rollbackError);
          }
          toggleModeCheckbox.checked = previousValue;
          const failureMessage = t('Error: {{error}}', {
            error: error?.message || t('Unknown error'),
          });
          showToast(failureMessage, 'error', 3000);
        } finally {
          reenable();
          updateMutualExclusivity();
        }
      };
    }

    if (hideOnReleaseCheckbox) {
      hideOnReleaseCheckbox.checked = !!state.CONFIG.popupHotkeyHideOnRelease;

      hideOnReleaseCheckbox.onchange = async () => {
        const previousValue = !!state.CONFIG.popupHotkeyHideOnRelease;
        const requestedValue = !!hideOnReleaseCheckbox.checked;
        const reenable = disableControlsKeepingFocus([hideOnReleaseCheckbox]);

        try {
          await configStore.update(
            (config) => {
              config.popupHotkeyHideOnRelease = requestedValue;
            },
            {
              apply: async (config) => {
                if (!config.popupHotkey) return;
                const registrationResult = await window.electronAPI.registerPopupHotkey(
                  config.popupHotkey
                );
                if (registrationResult?.success !== true) {
                  throw new Error(
                    registrationResult?.error || t('Failed to apply popup hotkey behavior')
                  );
                }
              },
            }
          );
          hideOnReleaseCheckbox.checked = requestedValue;
          // showToast already imported at top
          showToast(
            requestedValue
              ? t('Window will hide when popup hotkey is released')
              : t('Window will stay visible when popup hotkey is released'),
            'success',
            2000
          );
        } catch (error) {
          log.error('Failed to save popup hotkey setting:', error);
          if (error?.rollbackError) {
            log.error('Failed to restore popup hotkey release behavior:', error.rollbackError);
          }
          hideOnReleaseCheckbox.checked = previousValue;
          const failureMessage = t('Error: {{error}}', {
            error: error?.message || t('Unknown error'),
          });
          showToast(failureMessage, 'error', 3000);
        } finally {
          reenable();
          updateMutualExclusivity();
        }
      };
    }

    // Set initial mutual exclusivity state
    updateMutualExclusivity();

    // Set hotkey button
    setBtn.onclick = () => {
      if (isCapturingPopupHotkey) {
        stopCapturingPopupHotkey();
        return;
      }
      startCapturingPopupHotkey();
    };

    // Clear button
    clearBtn.onclick = async () => {
      if (isCapturingPopupHotkey) stopCapturingPopupHotkey();
      try {
        const result = await window.electronAPI.unregisterPopupHotkey();
        if (result?.success) {
          input.value = '';
          input.placeholder = t('Not set');
          clearBtn.style.display = 'none';
          void configStore.update(
            (config) => {
              config.popupHotkey = '';
            },
            { persist: false }
          );
          // showToast already imported at top
          showToast(t('Popup hotkey cleared'), 'success');
          if (result.warning) {
            showToast(result.warning, 'warning', 4000);
          }
        } else {
          // Main kept the hotkey (its removal could not be saved), so the field still shows it.
          showToast(result?.error || t('Failed to clear popup hotkey'), 'error');
        }
      } catch (error) {
        log.error('Failed to clear popup hotkey:', error);
        // showToast already imported at top
        showToast(t('Failed to clear popup hotkey'), 'error');
      }
    };

    // Preset hotkey buttons
    const presetButtons = document.querySelectorAll('.preset-hotkey-btn');
    presetButtons.forEach((btn) => {
      // The chip says the keys as this platform prints them; the accelerator it registers is the same.
      btn.textContent = formatHotkey(btn.dataset.hotkey);
      btn.onclick = async () => {
        if (isCapturingPopupHotkey) stopCapturingPopupHotkey();
        const hotkey = btn.dataset.hotkey;
        try {
          const result = await window.electronAPI.registerPopupHotkey(hotkey);
          if (result.success) {
            input.value = formatHotkey(hotkey);
            input.placeholder = formatHotkey(hotkey);
            clearBtn.style.display = 'inline-block';
            void configStore.update(
              (config) => {
                config.popupHotkey = hotkey;
              },
              { persist: false }
            );
            // showToast already imported at top
            await refreshDesktopIntegration();
            showToast(
              result.binding?.requiresCompositorBinding
                ? t(
                    'Shortcut target registered. Copy its binding from the Hyprland shortcuts panel.'
                  )
                : t('Popup hotkey set to {{hotkey}}', { hotkey: formatHotkey(hotkey) }),
              'success'
            );
          } else {
            // showToast already imported at top
            showToast(describeHotkeyFailure(result, t('Failed to set popup hotkey')), 'error');
            if (result.conflictEntityId) flashHotkeyRow(result.conflictEntityId);
          }
        } catch (error) {
          log.error('Failed to set preset hotkey:', error);
          // showToast already imported at top
          showToast(t('Failed to set popup hotkey'), 'error');
        }
      };
    });
  } catch (error) {
    log.error('Error initializing popup hotkey:', error);
  }
}

// The suggestion chips and Clear sit beside the recorder; while it listens they would only be a
// way to abandon it halfway.
function setPopupHotkeyControlsRecording(recording) {
  document.querySelectorAll('.preset-hotkey-btn, #popup-hotkey-clear-btn').forEach((control) => {
    control.disabled = recording;
  });
  // The field's value is an instruction while it listens, and the stylesheet sets it as text, not
  // as the code a hotkey is set in. The entity rows' fields are marked the same way.
  const field = document.getElementById('popup-hotkey-input');
  if (recording) field?.setAttribute('data-recording', 'true');
  else field?.removeAttribute('data-recording');
}

function startCapturingPopupHotkey() {
  isCapturingPopupHotkey = true;
  const input = document.getElementById('popup-hotkey-input');
  const setBtn = document.getElementById('popup-hotkey-set-btn');

  if (input) {
    input.value = t('Press keys... (Esc to cancel)');
    input.focus();
  }
  if (setBtn) {
    // The footer's Cancel throws away the whole form; this one only ends the recording.
    setBtn.textContent = t('Stop recording');
    setBtn.classList.add('btn-danger');
    setBtn.classList.remove('btn-secondary');
  }
  setPopupHotkeyControlsRecording(true);
  // Frees the global shortcuts, so an entity's chord reaches this recorder instead of acting.
  popupHotkeyRecording = startHotkeyRecording();

  // Capture keydown event
  const captureHandler = async (e) => {
    // Escape ends the recording, as the hint says, instead of being offered as the hotkey (and
    // turned into an error toast); Tab leaves the field, which ends it too.
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      stopCapturingPopupHotkey();
      return;
    }
    if (e.key === 'Tab') {
      stopCapturingPopupHotkey({ keepFocus: true });
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    // The same recorder as the entity hotkeys use: by physical key, so Space, the arrows and
    // Shift+digit work and the key is the one the keyboard hook sees. A modifier alone waits for
    // its key; a key with nothing but Shift is only a capital letter, and says what to add.
    const recorded = recordKeyEvent(e);
    if (!recorded.complete) {
      if (input && recorded.needsModifier) input.value = describeRecording(recorded);
      return;
    }
    const hotkey = recorded.accelerator;
    // The recording is over: main registers the shortcuts again before it checks this one.
    popupHotkeyRecording?.end();

    try {
      const result = await window.electronAPI.registerPopupHotkey(hotkey);
      if (result.success) {
        if (input) {
          input.value = formatHotkey(hotkey);
          input.placeholder = formatHotkey(hotkey);
        }
        const clearBtn = document.getElementById('popup-hotkey-clear-btn');
        if (clearBtn) clearBtn.style.display = 'inline-block';
        void configStore.update(
          (config) => {
            config.popupHotkey = hotkey;
          },
          { persist: false }
        );
        // showToast already imported at top
        await refreshDesktopIntegration();
        showToast(
          result.binding?.requiresCompositorBinding
            ? t('Shortcut target registered. Copy its binding from the Hyprland shortcuts panel.')
            : t('Popup hotkey set to {{hotkey}}', { hotkey: formatHotkey(hotkey) }),
          'success'
        );
      } else {
        // showToast already imported at top
        showToast(describeHotkeyFailure(result, t('Failed to set popup hotkey')), 'error');
        if (result.conflictEntityId) flashHotkeyRow(result.conflictEntityId);
        if (input) input.value = formatHotkey(state.CONFIG.popupHotkey);
      }
    } catch (error) {
      log.error('Failed to register popup hotkey:', error);
      // showToast already imported at top
      showToast(t('Failed to register popup hotkey'), 'error');
      if (input) input.value = formatHotkey(state.CONFIG.popupHotkey);
    }

    stopCapturingPopupHotkey();
  };

  // Clicking elsewhere, or switching to another window, leaves nothing to record into. Pressing the
  // recorder's own button blurs the field first and is left to that button's click, which ends the
  // recording; abandoning here would let the click start a new one.
  const abandon = (event) => {
    if (event?.relatedTarget === setBtn) return;
    stopCapturingPopupHotkey({ keepFocus: true });
  };

  // Store handlers for cleanup
  input._captureHandler = captureHandler;
  input._captureAbandon = abandon;
  document.addEventListener('keydown', captureHandler, true);
  input?.addEventListener('blur', abandon);
  window.addEventListener('blur', abandon);
}

function stopCapturingPopupHotkey({ keepFocus = false } = {}) {
  isCapturingPopupHotkey = false;
  popupHotkeyRecording?.end();
  popupHotkeyRecording = null;
  const input = document.getElementById('popup-hotkey-input');
  const setBtn = document.getElementById('popup-hotkey-set-btn');

  if (input) {
    // The blur listeners go first: blurring the field below would otherwise stop the recording again.
    if (input._captureAbandon) {
      input.removeEventListener('blur', input._captureAbandon);
      window.removeEventListener('blur', input._captureAbandon);
      input._captureAbandon = null;
    }
    input.value = formatHotkey(state.CONFIG.popupHotkey);
    input.placeholder = formatHotkey(state.CONFIG.popupHotkey) || t('Not set');
    if (!keepFocus) input.blur();

    if (input._captureHandler) {
      document.removeEventListener('keydown', input._captureHandler, true);
      input._captureHandler = null;
    }
  }

  if (setBtn) {
    setBtn.textContent = t('Set hotkey');
    setBtn.classList.remove('btn-danger');
    setBtn.classList.add('btn-secondary');
  }
  setPopupHotkeyControlsRecording(false);
}

// Hyprland blurs the widget only while its own blur is on, and Omarchy ships with it off. Say so
// under Frosted glass, and on Omarchy offer to turn it on for the widget alone.
async function refreshDesktopBlur() {
  const row = document.getElementById('desktop-blur-row');
  if (!row || !window.electronAPI?.getDesktopBlurStatus) return;
  const status = await window.electronAPI.getDesktopBlurStatus();
  renderDesktopBlur(status);
}

function renderDesktopBlur(status) {
  const row = document.getElementById('desktop-blur-row');
  const text = document.getElementById('desktop-blur-status');
  const button = document.getElementById('desktop-blur-toggle');
  if (!row || !text || !button) return;
  const frosted = !!document.getElementById('frosted-glass')?.checked;
  const needsRetry = status?.enabled && status.widgetRuleFailed;
  renderFrostedGlassHelp(!!status?.enabled && !needsRetry);
  // A blur this app turned on can be turned off with Frosted glass off, and only from here.
  row.hidden =
    !status?.supported ||
    (!frosted && !(status.enabled && status.managed)) ||
    (status.enabled && !status.managed && !needsRetry);
  if (row.hidden) return;
  if (needsRetry) {
    text.textContent = t("Could not change Hyprland's blur.");
  } else if (status.enabled) {
    text.textContent = t('Hyprland blurs the widget. Other windows are not blurred.');
  } else if (status.canManage) {
    text.textContent = t("Hyprland's blur is off, so the widget is tinted but not frosted.");
  } else {
    text.textContent = t(
      "Hyprland's blur is off, so the widget is tinted but not frosted. Set decoration:blur:enabled in your Hyprland config to frost it."
    );
  }
  button.classList.toggle('hidden', !status.canManage);
  button.textContent =
    status.enabled && !needsRetry
      ? t('Turn off blur for the widget')
      : t('Turn on blur for the widget');
  button.onclick = async () => {
    const reenable = disableControlsKeepingFocus([button]);
    try {
      const result = await window.electronAPI.setDesktopBlur(!status.enabled || needsRetry);
      if (!result?.success) showToast(t("Could not change Hyprland's blur."), 'error');
      renderDesktopBlur(result?.status || status);
    } finally {
      reenable();
    }
  };
}

/** The name to show for the shortcut the desktop last delivered, whose id is an internal one. */
function describeShortcutId(id) {
  if (typeof id !== 'string' || !id) return '';
  if (id === 'popup-toggle') return t('Popup hotkey');
  const entityId = id.startsWith('entity.') ? id.slice('entity.'.length) : id;
  const entity = state.STATES?.[entityId];
  return entity ? utils.getEntityDisplayName(entity) : entityId;
}

// The bindings shown when the last hotkey change was made, to tell when the panel is out of date.
let desktopIntegrationHotkeys = null;

function getHotkeySignature(config) {
  return JSON.stringify([
    config?.popupHotkey || '',
    !!config?.popupHotkeyToggleMode,
    !!config?.popupHotkeyHideOnRelease,
    config?.globalHotkeys || null,
  ]);
}

/**
 * Bring the Hyprland bindings up to date after a hotkey changed somewhere else (a popup hotkey
 * cleared, an entity hotkey assigned or removed, the entity hotkeys switch). Every one of them
 * reaches here as a config change, which is why this is looked for in the config rather than at
 * each place that changes one. Does nothing until the panel has been shown once.
 */
async function refreshDesktopIntegrationIfHotkeysChanged(config = state.CONFIG) {
  const signature = getHotkeySignature(config);
  if (desktopIntegrationHotkeys === null || signature === desktopIntegrationHotkeys) return;
  if (!isSettingsModalOpen()) return;
  await refreshDesktopIntegration();
}

// What to change in a Hyprland bind that still names the retired app id, in the user's language. Main
// logs the same advice in English; it sends the parts so the panel can say it in the right words.
function describeLegacyDesktopActivation(activation, appId) {
  if (!activation?.legacyAppId || !activation.id || !appId) return activation?.notice || '';
  const values = {
    shortcut: describeShortcutId(activation.id),
    legacyAppId: activation.legacyAppId,
    target: `${appId}:${activation.id}`,
    binding: activation.binding,
  };
  return activation.binding
    ? t(
        'Hyprland sent “{{shortcut}}” through the old app name “{{legacyAppId}}”. That still works for now; change the bind to “{{target}}”, for example: {{binding}}',
        values
      )
    : t(
        'Hyprland sent “{{shortcut}}” through the old app name “{{legacyAppId}}”. That still works for now; change the bind to “{{target}}”.',
        values
      );
}

async function refreshDesktopIntegration({ announce = false } = {}) {
  void refreshDesktopBlur().catch((error) => {
    log.error('Failed to read Hyprland blur status:', error);
  });
  const panel = document.getElementById('desktop-integration');
  if (!panel || !window.electronAPI.getDesktopIntegration) return;
  const output = document.getElementById('desktop-bindings');
  const copyButton = document.getElementById('desktop-bindings-copy');
  // Keep the controls usable even before Hyprland detection succeeds.
  copyButton.onclick = async () => {
    // Nothing is set, so there is nothing to copy; copying an empty string would only clear the
    // clipboard and report success.
    if (!output.value) return;
    if (await copyTextToClipboard(output.value)) {
      showToast(t('Bindings copied'), 'success');
      return;
    }
    output.focus();
    output.select();
    showToast(t('Select and copy the bindings manually.'), 'info');
  };
  document.getElementById('desktop-integration-refresh').onclick = () =>
    refreshDesktopIntegration({ announce: true });
  const info = await window.electronAPI.getDesktopIntegration();
  desktopIntegrationInfo = info;
  desktopIntegrationHotkeys = getHotkeySignature(state.CONFIG);
  renderHotkeyImmediateNotes();
  renderLayerModeGuidance();
  panel.hidden = !info?.hyprland;
  if (!info?.hyprland) return;
  const format = document.getElementById('desktop-bindings-format');
  const renderBindings = () => {
    const field = format?.value === 'hyprlang' ? 'legacyBinding' : 'binding';
    const lines = (info.shortcuts || []).map((shortcut) => shortcut[field]).filter(Boolean);
    output.value = lines.join('\n');
    output.placeholder = t(
      'Set a popup hotkey or turn on entity hotkeys below, then copy the bindings here.'
    );
    copyButton.disabled = lines.length === 0;
    // Every bind is visible without scrolling, up to ten lines.
    output.rows = Math.min(10, Math.max(4, lines.length));
  };
  renderBindings();
  if (format) format.onchange = renderBindings;
  const activationTime = Date.parse(info.lastActivation?.at || '');
  const status = document.getElementById('desktop-integration-status');
  if (!(info.shortcuts || []).length) {
    status.textContent = t('No shortcuts are set yet.');
  } else {
    status.textContent = info.lastActivation
      ? t('Last shortcut received: {{id}} at {{time}}', {
          id: describeShortcutId(info.lastActivation.id),
          time: Number.isNaN(activationTime)
            ? info.lastActivation.at
            : formatClockDateTime(activationTime),
        })
      : t('No shortcut received yet. Press a configured shortcut, then refresh.');
  }
  // A bind still written for a retired app id keeps working, but only the
  // panel and the log say so; the replacement is the binding shown above.
  const legacy = document.getElementById('desktop-integration-legacy');
  if (legacy) {
    legacy.hidden = !info.legacyActivation;
    legacy.textContent = describeLegacyDesktopActivation(info.legacyActivation, info.appId);
  }
  // The button gives no other sign that it did anything when nothing has changed.
  if (announce) showToast(t('Shortcut status updated.'), 'info', 2000);
}

export {
  isCapturingPopupHotkey,
  renderFrostedGlassHelp,
  relocalizePopupHotkeyText,
  initializePopupHotkey,
  stopCapturingPopupHotkey,
  refreshDesktopBlur,
  refreshDesktopIntegrationIfHotkeysChanged,
  refreshDesktopIntegration,
};
