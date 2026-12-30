/** Load locale packs, track downloads and apply language selections. */
import { setDescribedByLine } from '../settings-help-links.js';
import state from '../state.js';
import configStore from '../config-store.js';
import log from '../logger.js';
import { showToast } from '../dialogs.js';
import { getLanguageDisplayName, getLocaleState, isolateLtr, t } from '../i18n.js';
import { formatClockDateTime } from '../format.js';
import { sessionDraft } from './session.js';
import { relocalizeOpenSettings } from './callbacks.js';

const BUILTIN_LANGUAGE_OPTIONS = new Set(['auto', 'en', 'de']);

// The pack version of a language the app carries built in (German), written in at build time; empty
// where the build wrote none (tests, a hand-run renderer).
function getBundledLocalePackVersion(locale) {
  const versions =
    typeof __BUNDLED_LOCALE_PACK_VERSIONS__ === 'object' ? __BUNDLED_LOCALE_PACK_VERSIONS__ : null;
  return versions?.[locale] || '';
}

// A built-in language needs no download, so it is neither "Not downloaded" nor a reason to say how
// to get languages; its downloadable pack is only an update, once it is newer than the built-in copy.
function isBuiltinLanguagePack(pack) {
  return !!pack?.locale && BUILTIN_LANGUAGE_OPTIONS.has(pack.locale);
}

let languageSaveQueue = Promise.resolve();

let localePackListCache = [];

let localePackListFailed = false;

let languagePackRefreshPromise = Promise.resolve();

let languagePackRefreshGeneration = 0;

function compareLocalePackVersions(a = '', b = '') {
  const toParts = (value) =>
    String(value || '')
      .split('.')
      .map((part) => Number.parseInt(part, 10))
      .map((part) => (Number.isNaN(part) ? 0 : part));
  const aParts = toParts(a);
  const bParts = toParts(b);
  const length = Math.max(aParts.length, bParts.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (aParts[index] || 0) - (bParts[index] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function getLanguagePackDisplayName(pack = {}) {
  return (
    pack.displayName || getLanguageDisplayName(pack.locale, pack.englishName || pack.locale || '')
  );
}

// The pack for the system's language when Auto is showing English for want of it.
function findSystemLanguagePackToDownload() {
  const { usingEnglishFallback, detectedLocale } = getLocaleState();
  if (!usingEnglishFallback) return null;
  const language = String(detectedLocale || '')
    .split('-')[0]
    .toLowerCase();
  return (
    localePackListCache.find(
      (pack) => !pack.installed && String(pack.locale || '').toLowerCase() === language
    ) || null
  );
}

// The card says only what the select does not: how to get more languages while some are still to
// download, which language Auto means, and when English is standing in for a pack not installed yet.
function updateLanguageSummaryText() {
  const downloadHint = document.getElementById('language-select-help');
  const systemSummary = document.getElementById('language-system-summary');
  const fallbackSummary = document.getElementById('language-fallback-summary');
  const languageSelect = document.getElementById('language-select');
  const localeState = getLocaleState();
  const selectedLocale = languageSelect?.value || state.CONFIG?.ui?.language || 'auto';
  const detectedLabel = getLanguageDisplayName(
    localeState.detectedLocale,
    localeState.detectedLocale || 'en'
  );

  // Nothing to say about downloading once every pack is installed, or while there are none to offer.
  const hasPackToDownload = localePackListCache.some(
    (pack) => !pack.installed && !isBuiltinLanguagePack(pack)
  );
  downloadHint?.classList.toggle('hidden', !hasPackToDownload);
  // The select is described by it only while it is shown: a hidden line is still read out.
  setDescribedByLine(languageSelect, downloadHint, hasPackToDownload);
  if (systemSummary) {
    // Only Auto follows the system, so only Auto needs to say what it found.
    systemSummary.classList.toggle('hidden', selectedLocale !== 'auto');
    systemSummary.textContent = t('System language detected: {{language}}', {
      language: detectedLabel,
    });
  }
  if (fallbackSummary) {
    // Auto stands in English for a system language whose pack is still to download; the line under
    // "System language detected" says so, or the two lines would contradict each other.
    const systemPack = selectedLocale === 'auto' ? findSystemLanguagePackToDownload() : null;
    const needsPack =
      !!systemPack ||
      (!BUILTIN_LANGUAGE_OPTIONS.has(selectedLocale) && localeState.activeLocale === 'en');
    fallbackSummary.classList.toggle('hidden', !needsPack);
    // Named in the interface's language, as the "System language detected" line above it is.
    fallbackSummary.textContent = systemPack
      ? t('Using English until the {{language}} language pack is downloaded.', {
          language: getLanguageDisplayName(systemPack.locale, systemPack.englishName),
        })
      : t('Using English until the selected language pack is installed.');
  }
}

function syncLanguageSelectOptions() {
  const languageSelect = document.getElementById('language-select');
  if (!languageSelect) return;
  const selectedValue = languageSelect.value || state.CONFIG?.ui?.language || 'auto';
  const builtinValues = BUILTIN_LANGUAGE_OPTIONS;

  Array.from(languageSelect.querySelectorAll('option'))
    .filter((option) => !builtinValues.has(option.value))
    .forEach((option) => option.remove());

  localePackListCache.forEach((pack) => {
    if (!pack?.locale || builtinValues.has(pack.locale)) return;
    const option = document.createElement('option');
    option.value = pack.locale;
    option.textContent = getLanguagePackDisplayName(pack);
    // The name is in its own language, so a screen reader reads it in that voice, as it does the
    // built-in English and Deutsch (marked in index.html). An option holds one language, though,
    // and "(Not downloaded)" is in the interface's: marked as Arabic, a German suffix was read with
    // the Arabic voice. An option with the suffix stays in the interface's.
    if (pack.installed) {
      option.lang = pack.locale;
    } else {
      option.disabled = true;
      option.textContent += ` (${t('Not downloaded')})`;
    }
    languageSelect.appendChild(option);
  });

  if (
    selectedValue &&
    !Array.from(languageSelect.options).some((option) => option.value === selectedValue)
  ) {
    const fallbackOption = document.createElement('option');
    fallbackOption.value = selectedValue;
    fallbackOption.disabled = !builtinValues.has(selectedValue);
    fallbackOption.textContent = `${getLanguageDisplayName(selectedValue, selectedValue)}${fallbackOption.disabled ? ` (${t('Not downloaded')})` : ''}`;
    languageSelect.appendChild(fallbackOption);
  }

  if (Array.from(languageSelect.options).some((option) => option.value === selectedValue)) {
    languageSelect.value = selectedValue;
  }
}

function renderLanguagePackList() {
  const container = document.getElementById('language-packs-list');
  const statusEl = document.getElementById('language-pack-status');
  if (!container) return;

  // Translate on each render so a cached failure follows language changes while Settings is open.
  const errorMessage = localePackListFailed ? t('Unable to load language packs right now.') : '';
  container.innerHTML = '';
  if (statusEl) {
    statusEl.classList.toggle('hidden', !localePackListFailed);
    statusEl.textContent = errorMessage;
  }

  if (!localePackListCache.length) {
    // The status line already shows the load error; don't repeat it in the list.
    if (localePackListFailed && statusEl) return;
    const empty = document.createElement('div');
    empty.className = 'help-text';
    empty.textContent =
      errorMessage || t('No downloadable language packs are currently available.');
    container.appendChild(empty);
    return;
  }

  localePackListCache.forEach((pack) => {
    const row = document.createElement('div');
    row.className = 'language-pack-row';
    const language = getLanguagePackDisplayName(pack);

    const info = document.createElement('div');
    info.className = 'language-pack-info';

    const name = document.createElement('div');
    name.className = 'language-pack-name';
    name.textContent = language;
    // The name is in its own language ("العربية", "हिन्दी"): marked as such, a screen reader reads it
    // in that voice and the browser picks that script's font, not the interface's.
    name.lang = pack.locale;

    const meta = document.createElement('div');
    meta.className = 'language-pack-meta';
    const builtIn = isBuiltinLanguagePack(pack) && !pack.installed;
    if (builtIn) {
      meta.textContent = t('Built in');
    } else {
      // The same words as the selector's suffix: a language is either downloaded or it is not.
      const stateLabel = pack.installed ? t('Installed') : t('Not downloaded');
      // "v1.2.64" is left-to-right text. In an Arabic line its digits would join the date after it
      // ("2026/10/v1.2.64"), so it keeps its own order.
      const versionLabel = pack.version ? isolateLtr(`v${pack.version}`) : '';
      const downloadedLabel = pack.downloadedAt
        ? ` • ${formatClockDateTime(pack.downloadedAt)}`
        : '';
      meta.textContent = `${stateLabel}${versionLabel ? ` • ${versionLabel}` : ''}${downloadedLabel}`;
    }

    info.appendChild(name);
    info.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'language-pack-actions';

    const versionAhead = builtIn
      ? !!getBundledLocalePackVersion(pack.locale) &&
        compareLocalePackVersions(
          pack.latestVersion || pack.version,
          getBundledLocalePackVersion(pack.locale)
        ) > 0
      : !!pack.updateAvailable ||
        (pack.latestVersion && compareLocalePackVersions(pack.latestVersion, pack.version) > 0);
    if ((pack.installed || builtIn) && versionAhead) {
      const updateBtn = document.createElement('button');
      updateBtn.type = 'button';
      updateBtn.className = 'btn btn-secondary btn-sm';
      updateBtn.dataset.localeAction = 'download';
      updateBtn.dataset.locale = pack.locale;
      updateBtn.textContent = t('Update');
      updateBtn.setAttribute('aria-label', t('Update {{language}}', { language }));
      actions.appendChild(updateBtn);
    } else if (!pack.installed && !builtIn) {
      const downloadBtn = document.createElement('button');
      downloadBtn.type = 'button';
      downloadBtn.className = 'btn btn-secondary btn-sm';
      downloadBtn.dataset.localeAction = 'download';
      downloadBtn.dataset.locale = pack.locale;
      downloadBtn.textContent = t('Download');
      downloadBtn.setAttribute('aria-label', t('Download {{language}}', { language }));
      actions.appendChild(downloadBtn);
    }

    if (pack.installed) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn btn-secondary btn-sm';
      removeBtn.dataset.localeAction = 'remove';
      removeBtn.dataset.locale = pack.locale;
      removeBtn.textContent = t('Remove');
      removeBtn.setAttribute('aria-label', t('Remove {{language}}', { language }));
      actions.appendChild(removeBtn);
    }

    row.appendChild(info);
    row.appendChild(actions);
    container.appendChild(row);
  });
}

async function refreshLanguagePackList(forceRefresh = false) {
  const generation = ++languagePackRefreshGeneration;
  try {
    localePackListFailed = false;
    if (!window?.electronAPI?.getLocalePacks) {
      localePackListCache = [];
    } else {
      const result = await window.electronAPI.getLocalePacks(forceRefresh);
      if (generation !== languagePackRefreshGeneration) return;
      if (Array.isArray(result)) {
        localePackListCache = result;
      } else {
        localePackListCache = Array.isArray(result?.installedPacks) ? result.installedPacks : [];
        localePackListFailed = true;
      }
    }
  } catch (error) {
    if (generation !== languagePackRefreshGeneration) return;
    log.error('Failed to load locale packs:', error);
    localePackListCache = Array.isArray(error?.installedPacks) ? error.installedPacks : [];
    localePackListFailed = true;
  }
  syncLanguageSelectOptions();
  renderLanguagePackList();
  updateLanguageSummaryText();
}

function refreshLanguagePackListInBackground(forceRefresh = false) {
  languagePackRefreshPromise = refreshLanguagePackList(forceRefresh).catch((error) => {
    log.error('Unexpected language pack refresh failure:', error);
  });
  return languagePackRefreshPromise;
}

function waitForLanguagePackRefresh() {
  return languagePackRefreshPromise;
}

async function persistLanguageSelection(nextLanguage) {
  const normalizedLanguage = String(nextLanguage || '').trim() || 'auto';
  return configStore.update({ ui: { ...state.CONFIG.ui, language: normalizedLanguage } });
}

function bindLanguageSettingsUi() {
  const languageSelect = document.getElementById('language-select');
  if (languageSelect) {
    languageSelect.value = state.CONFIG?.ui?.language || 'auto';
    // Saves run one at a time instead of disabling the select, which would drop keyboard focus
    // while someone arrows through the languages. A choice already replaced by a newer one is
    // skipped.
    languageSelect.onchange = () => {
      updateLanguageSummaryText();
      languageSaveQueue = languageSaveQueue.then(async () => {
        const previousLanguage = state.CONFIG?.ui?.language || 'auto';
        const nextLanguage = languageSelect.value || previousLanguage;
        if (nextLanguage === previousLanguage) return;
        try {
          await persistLanguageSelection(nextLanguage);
        } catch (error) {
          log.error('Failed to update language selection:', error);
          if (languageSelect.value === nextLanguage) {
            languageSelect.value = previousLanguage;
            updateLanguageSummaryText();
          }
          showToast(t('Failed to save language selection'), 'error', 2600);
        }
      });
      return languageSaveQueue;
    };
  }

  const languagePackList = document.getElementById('language-packs-list');
  if (languagePackList) {
    languagePackList.onclick = async (event) => {
      const button = event.target.closest('[data-locale-action]');
      if (!button) return;
      const locale = button.dataset.locale;
      const action = button.dataset.localeAction;
      if (!locale || !action) return;

      const hadFocus = button === document.activeElement;
      button.disabled = true;
      try {
        if (action === 'download') {
          const result = await window.electronAPI.downloadLocalePack(locale);
          localePackListCache = Array.isArray(result?.packs) ? result.packs : localePackListCache;
          await refreshLocaleIfAffected(locale);
          showToast(
            t('Language pack downloaded: {{language}}', {
              language: getLanguageDisplayName(locale, locale),
            }),
            'success',
            2200
          );
        } else if (action === 'remove') {
          await window.electronAPI.removeLocalePack(locale);
          await refreshLocaleIfAffected(locale);
          showToast(
            t('Language pack removed: {{language}}', {
              language: getLanguageDisplayName(locale, locale),
            }),
            'success',
            2200
          );
        }
      } catch (error) {
        log.error(`Failed locale pack action: ${action}`, error);
        showToast(
          action === 'remove'
            ? t('Failed to remove language pack')
            : t('Failed to download language pack'),
          'error',
          2600
        );
      } finally {
        await refreshLanguagePackList(true);
        if (hadFocus) focusLanguagePackRow(locale);
      }
    };
  }
}

/**
 * Switch the interface language right away when a download or removal changes the pack in use,
 * rather than on the next launch. A removed active language falls back to English with the
 * same "Using English" notice as at startup; the selection stays for a later re-download.
 */
async function refreshLocaleIfAffected(locale) {
  const baseLocale = (locale || '').split('-')[0].toLowerCase();
  const { activeLocale, requestedLocale } = getLocaleState();
  const inUse = [activeLocale, requestedLocale].some(
    (value) => (value || '').split('-')[0].toLowerCase() === baseLocale
  );
  if (!inUse || !sessionDraft.settingsUiHooks?.refreshLocale) return;
  try {
    await sessionDraft.settingsUiHooks.refreshLocale();
    relocalizeOpenSettings();
  } catch (error) {
    log.error('Failed to refresh the interface language:', error);
  }
}

// The pack list re-renders after every action; keep keyboard focus on the same language's row.
function focusLanguagePackRow(locale) {
  const buttons = Array.from(
    document.querySelectorAll('#language-packs-list button[data-locale]:not(:disabled)')
  );
  // An offline catalog drops a removed pack's row; fall back to the language selector.
  const target =
    buttons.find((button) => button.dataset.locale === locale) ||
    document.getElementById('language-select');
  target?.focus({ preventScroll: true });
}

export {
  updateLanguageSummaryText,
  syncLanguageSelectOptions,
  renderLanguagePackList,
  refreshLanguagePackListInBackground,
  waitForLanguagePackRefresh,
  bindLanguageSettingsUi,
};
