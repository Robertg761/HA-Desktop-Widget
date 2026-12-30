/** Populate device choices and maintain select labels and contextual help. */
import { setDescribedByLine } from '../settings-help-links.js';
import state from '../state.js';
import log from '../logger.js';
import { isFrostedGlassAvailable } from '../ui-utils.js';
import * as utils from '../utils.js';
import { t } from '../i18n.js';
import { compareNames } from '../format.js';
import { markSettingsTouched } from './session.js';

// Called at render time so the warning follows the active language.
const getFrostedGlassUnavailableMessage = () => t('Needs Windows 11 version 22H2 or later.');

// While Frosted glass is off the effects are held back, not turned off: the switch keeps its
// position and the effects return with the glass. The line says which of the two it is.
const getWeatherEffectsGlassWarning = (effectsOn = false) =>
  isFrostedGlassAvailable(state.CONFIG)
    ? effectsOn
      ? t('Subtle weather effects need Frosted glass, so they are paused.')
      : t('Turn on Frosted glass background before enabling subtle weather effects.')
    : getFrostedGlassUnavailableMessage();

const WEATHER_UNAVAILABLE_STATES = new Set(['unknown', 'unavailable']);

function isAvailableWeatherEntity(entity) {
  if (typeof entity?.entity_id !== 'string' || !entity.entity_id.startsWith('weather.')) {
    return false;
  }
  return !WEATHER_UNAVAILABLE_STATES.has(String(entity.state || '').toLowerCase());
}

function getAvailableWeatherEntities() {
  return Object.values(state.STATES || {})
    .filter(isAvailableWeatherEntity)
    .sort((a, b) => compareNames(utils.getEntityDisplayName(a), utils.getEntityDisplayName(b)));
}

function populateWeatherEntitySelect() {
  const select = document.getElementById('weather-entity-select');
  const help = document.getElementById('weather-entity-help');
  if (!select) return;

  const availableEntities = getAvailableWeatherEntities();
  const selectedEntityId = state.CONFIG?.selectedWeatherEntity;
  const selectedEntity = selectedEntityId ? state.STATES?.[selectedEntityId] : null;
  const selectedIsAvailable = availableEntities.some(
    (entity) => entity.entity_id === selectedEntityId
  );

  select.replaceChildren();
  const automaticOption = document.createElement('option');
  automaticOption.value = '';
  automaticOption.textContent = t('Automatic (first available)');
  select.appendChild(automaticOption);

  // Keep a saved but temporarily unavailable weather source visible and intact. The
  // widget falls back to Automatic until Home Assistant reports it as available again.
  if (
    typeof selectedEntityId === 'string' &&
    !selectedIsAvailable &&
    selectedEntityId.startsWith('weather.')
  ) {
    const unavailableOption = document.createElement('option');
    unavailableOption.value = selectedEntityId;
    unavailableOption.disabled = true;
    unavailableOption.dataset.savedUnavailable = 'true';
    unavailableOption.textContent = t('Unavailable saved source: {{entityId}}', {
      entityId: selectedEntity ? utils.getEntityDisplayName(selectedEntity) : selectedEntityId,
    });
    select.appendChild(unavailableOption);
  }

  availableEntities.forEach((entity) => {
    const option = document.createElement('option');
    option.value = entity.entity_id;
    option.textContent = `${utils.getEntityDisplayName(entity)} (${entity.entity_id})`;
    select.appendChild(option);
  });

  select.value =
    selectedIsAvailable || select.querySelector('[data-saved-unavailable]') ? selectedEntityId : '';

  if (help) {
    if (
      typeof selectedEntityId === 'string' &&
      !selectedIsAvailable &&
      selectedEntityId.startsWith('weather.')
    ) {
      help.textContent = t(
        'The saved weather source is unavailable. The widget is using the first available source until it returns.'
      );
    } else if (availableEntities.length) {
      help.textContent = t('Choose the Home Assistant weather entity used by the weather card.');
    } else {
      help.textContent = t(
        'No available weather entities found. Connect Home Assistant or try again later.'
      );
    }
  }
}

// A row select's value can still end in an ellipsis (a narrow window, large text, a long
// translation). Then its title says the whole value, as the sync folder field's does, and only
// then: on a select that shows its whole value the title was a tooltip repeating it, and screen
// readers read it out again after the value. The value is measured in the select's own font
// against the room between its padding, so a select on a page not shown (no room) gets none, and
// pointing at a select measures it again as it is laid out now.
let rowSelectTextContext = null;

function isRowSelectValueCut(select, text) {
  const style = getComputedStyle(select);
  const room =
    select.clientWidth -
    (parseFloat(style.paddingLeft) || 0) -
    (parseFloat(style.paddingRight) || 0);
  if (!(room > 0)) return false;
  rowSelectTextContext ||=
    typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1).getContext('2d') : null;
  if (typeof rowSelectTextContext?.measureText !== 'function') return false;
  rowSelectTextContext.font = style.font;
  return rowSelectTextContext.measureText(text).width > room;
}

function syncRowSelectTitle(select) {
  if (!select?.matches?.('.setting-row > select')) return;
  const text = select.selectedOptions?.[0]?.textContent.trim() || '';
  if (text && isRowSelectValueCut(select, text)) select.title = text;
  else select.removeAttribute('title');
}

function syncRowSelectTitles(root) {
  root?.querySelectorAll('.setting-row > select').forEach(syncRowSelectTitle);
}

// The tray is the menu bar on macOS, where Hide to tray told Mac users to look for a tray. The
// keys are swapped rather than the text, so a language change keeps the right ones.
const HIDE_ON_BLUR_TEXT = {
  tray: {
    label: 'Hide to tray when focus is lost',
    help: 'Clicking another window or switching apps hides the widget. Reopen it from the tray or with your popup hotkey. Desktop pins stay visible.',
  },
  menuBar: {
    label: 'Hide to menu bar when focus is lost',
    help: 'Clicking another window or switching apps hides the widget. Reopen it from the menu bar or with your popup hotkey. Desktop pins stay visible.',
  },
};

function renderHideOnBlurText() {
  const text =
    window.electronAPI?.platform === 'darwin' ? HIDE_ON_BLUR_TEXT.menuBar : HIDE_ON_BLUR_TEXT.tray;
  const label = document.querySelector('label[for="hide-on-blur"] [data-i18n]');
  const help = document.getElementById('hide-on-blur-help');
  [
    [label, text.label],
    [help, text.help],
  ].forEach(([node, key]) => {
    if (!node) return;
    node.dataset.i18n = key;
    node.textContent = t(key);
  });
}

// The media tile's player is a native select: it brings the keyboard model and the screen reader
// roles for free, and it looks like the other selects on the page. `selected` is the value to show,
// which is the saved player unless a choice not saved yet has to survive a rebuild.
function populateMediaPlayerSelect(selected = state.CONFIG.primaryMediaPlayer || '') {
  try {
    const select = document.getElementById('primary-media-player');
    if (!select) {
      console.warn('Media player select not found');
      return;
    }

    const mediaPlayers = Object.values(state.STATES || {})
      .filter((entity) => entity.entity_id.startsWith('media_player.'))
      .sort((a, b) => {
        return compareNames(utils.getEntityDisplayName(a), utils.getEntityDisplayName(b));
      });

    const options = [
      new Option(t('None (hide media tile)'), ''),
      ...mediaPlayers.map(
        (entity) => new Option(utils.getEntityDisplayName(entity), entity.entity_id)
      ),
    ];
    // A player Home Assistant is not reporting right now (offline, renamed) keeps its place;
    // without it the select would show "None" and saving would quietly clear the choice. That
    // goes for the saved player and for one picked in this form that has gone since.
    const saved = state.CONFIG.primaryMediaPlayer || '';
    for (const entityId of new Set([saved, selected])) {
      if (entityId && !mediaPlayers.some((entity) => entity.entity_id === entityId)) {
        options.push(new Option(t('Unavailable: {{entityId}}', { entityId }), entityId));
      }
    }
    select.replaceChildren(...options);
    select.value = selected;
    // With no media player to pick and none chosen or saved, the select has nothing to offer but
    // "None"; say so instead of leaving a control that looks usable.
    const nothingToPick = mediaPlayers.length === 0 && !saved && !selected;
    select.disabled = nothingToPick;
    const emptyNote = document.getElementById('primary-media-player-empty');
    emptyNote?.classList.toggle('hidden', !nothingToPick);
    setDescribedByLine(select, emptyNote, nothingToPick);

    // Bound once: the select outlives each opening of Settings.
    if (!select.dataset.bound) {
      select.addEventListener('change', () => markSettingsTouched('primaryMediaPlayer'));
      select.dataset.bound = 'true';
    }
  } catch (error) {
    log.error('Error populating media player select:', error);
  }
}

export {
  getFrostedGlassUnavailableMessage,
  getWeatherEffectsGlassWarning,
  getAvailableWeatherEntities,
  populateWeatherEntitySelect,
  syncRowSelectTitle,
  syncRowSelectTitles,
  renderHideOnBlurText,
  populateMediaPlayerSelect,
};
