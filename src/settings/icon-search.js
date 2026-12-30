/** Build and rank the localized emoji catalog for entity icon searches. */
import { createEmojiSupportCheck } from '../emoji-support.js';
import { getEmojiNameLanguage, loadEmojiNames } from '../emoji-names.js';
import log from '../logger.js';
import { getLocaleState } from '../i18n.js';
import { foldSearchMarks } from '../format.js';

const ICON_GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

const CUSTOM_ENTITY_ICON_FALLBACKS = [
  '💡',
  '🔌',
  '💨',
  '🌡️',
  '💧',
  '🔋',
  '⚡',
  '📈',
  '🏃',
  '🧍',
  '🚪',
  '🪟',
  '✔️',
  '❌',
  '🎵',
  '📷',
  '🔒',
  '🔓',
  '🏠',
  '✈️',
  '⏲️',
  '🛡️',
  '🤖',
  '✨',
  '🧹',
  '🔥',
  '❄️',
  '🌙',
  '☀️',
  '⭐',
  '🛋️',
  '🛏️',
  '🍳',
  '🚿',
];

const CUSTOM_ENTITY_ICON_SEARCH_ALIASES = {
  '💡': ['light', 'lamp', 'bulb'],
  '🔌': ['plug', 'socket', 'power'],
  '💨': ['fan', 'wind', 'air'],
  '🌡️': ['temperature', 'thermometer', 'temp', 'thermostat', 'climate', 'hvac'],
  '💧': ['humidity', 'water', 'moisture'],
  '🔋': ['battery', 'charge', 'power'],
  '⚡': ['energy', 'electric', 'power'],
  '📈': ['sensor', 'chart', 'trend'],
  '🏃': ['motion', 'active', 'running'],
  '🧍': ['motion', 'clear', 'idle'],
  '🚪': ['door', 'entry'],
  '🪟': ['window'],
  '✔️': ['on', 'enabled', 'detected'],
  '❌': ['off', 'disabled', 'clear'],
  '🎵': ['media', 'music', 'audio'],
  '📷': ['camera', 'snapshot'],
  '🔒': ['lock', 'locked', 'secure'],
  '🔓': ['unlock', 'unlocked', 'open'],
  '🏠': ['home', 'house', 'garage'],
  '✈️': ['away', 'travel', 'vacation'],
  '⏲️': ['timer', 'countdown', 'clock'],
  '🛡️': ['security', 'shield', 'alarm'],
  '🤖': ['automation', 'robot', 'bot'],
  '✨': ['scene', 'sparkle'],
  '🧹': ['vacuum', 'clean', 'cleanup'],
  '🔥': ['heat', 'heating', 'fire'],
  '❄️': ['cool', 'cooling', 'cold'],
  '🌙': ['night', 'sleep', 'moon'],
  '☀️': ['day', 'sun', 'bright'],
  '⭐': ['favorite', 'star'],
  '🛋️': ['living room', 'sofa'],
  '🛏️': ['bedroom', 'bed', 'sleep'],
  '🍳': ['kitchen', 'cook', 'food'],
  '🚿': ['bathroom', 'shower'],
  // Devices Home Assistant users name their entities after. The emoji catalog carries no words of
  // its own, so a search for these finds nothing without them.
  '📺': ['tv', 'television', 'screen'],
  '🖥️': ['computer', 'desktop', 'monitor', 'pc', 'screen'],
  '💻': ['computer', 'laptop', 'pc'],
  '🚗': ['car', 'garage', 'vehicle', 'auto'],
  '🚙': ['car', 'suv', 'vehicle'],
  '🐶': ['dog', 'puppy', 'pet'],
  '🐕': ['dog', 'pet'],
  '🐱': ['cat', 'kitten', 'pet'],
  '🐈': ['cat', 'pet'],
  '🧺': ['laundry', 'washer', 'washing machine', 'dryer'],
  '🫧': ['washer', 'washing machine', 'dishwasher', 'bubbles'],
  '🧼': ['soap', 'wash', 'washer', 'dishwasher'],
  '🧊': ['fridge', 'refrigerator', 'freezer', 'ice'],
  '📡': ['router', 'antenna', 'satellite'],
  '🛜': ['wifi', 'router', 'wireless', 'network'],
  '📶': ['wifi', 'signal', 'network', 'router'],
  '🌐': ['network', 'internet', 'router'],
  '🔔': ['doorbell', 'bell', 'chime', 'notification'],
  '🛎️': ['doorbell', 'bell'],
  '🔊': ['speaker', 'sound', 'volume', 'audio'],
  '🔉': ['speaker', 'sound', 'volume'],
  '☕': ['coffee', 'tea', 'kettle', 'mug'],
  '🖨️': ['printer'],
  '📱': ['phone', 'mobile'],
  '🚨': ['alarm', 'siren', 'smoke'],
  '🧯': ['smoke', 'fire extinguisher'],
  '🪴': ['plant', 'garden'],
  '📬': ['mailbox', 'mail', 'post'],
  '📦': ['package', 'parcel', 'delivery'],
};

const CUSTOM_ENTITY_ICON_KEYWORD_GROUPS = {
  tree: ['🌲', '🌳', '🌴', '🎄', '🌵', '🎋', '🪾'],
  forest: ['🌲', '🌳', '🌴', '🏕️'],
  plant: ['🌱', '🪴', '🌿', '☘️', '🍀', '🎍', '🎋', '🪾', '🌾'],
  flower: ['🌸', '💮', '🪷', '🏵️', '🌹', '🥀', '🌺', '🌻', '🌼', '🌷', '🪻', '💐'],
  leaf: ['🍃', '🍂', '🍁', '🌿', '☘️', '🍀'],
  nature: ['🌲', '🌳', '🌴', '🌵', '🌱', '🌿', '🍃', '🍂', '🍁', '🌊', '⛰️', '🏞️'],
  weather: [
    '☀️',
    '🌤️',
    '⛅',
    '🌥️',
    '☁️',
    '🌦️',
    '🌧️',
    '⛈️',
    '🌩️',
    '🌨️',
    '❄️',
    '🌫️',
    '🌪️',
    '🌈',
    '☔',
  ],
  rain: ['🌧️', '☔', '🌦️', '⛈️'],
  snow: ['❄️', '☃️', '⛄', '🌨️'],
  sun: ['☀️', '🌤️', '🌞'],
  moon: ['🌙', '🌕', '🌖', '🌗', '🌘', '🌑', '🌒', '🌓', '🌔'],
  fire: ['🔥', '🧯', '♨️', '💥'],
  water: ['💧', '🌊', '🚿', '🛁', '🚰'],
  home: ['🏠', '🏡', '🏘️', '🏚️', '🛋️', '🛏️', '🪑', '🚪', '🪟'],
  kitchen: ['🍳', '🍽️', '🥣', '🥄', '🧂', '🧊'],
  bedroom: ['🛏️', '🛌'],
  bathroom: ['🚿', '🛁', '🚽', '🧻'],
  security: ['🛡️', '🔒', '🔓', '🚨', '🔔', '📹'],
  power: ['⚡', '🔋', '🔌', '🪫', '💡'],
  media: ['🎵', '🎶', '🎼', '🎧', '📻', '📺', '📷', '🎬'],
  camera: ['📷', '📸', '📹'],
  robot: ['🤖', '⚙️', '🦾', '🧠'],
  timer: ['⏲️', '⏰', '⌚', '🕒', '🕓', '🕔', '🕕', '🕖', '🕗', '🕘', '🕙', '🕚', '🕛'],
  favorite: ['⭐', '🌟', '✨', '💖', '💛'],
  travel: ['✈️', '🚗', '🚙', '🚌', '🚆', '🛳️'],
  animal: [
    '🐶',
    '🐱',
    '🐭',
    '🐹',
    '🐰',
    '🦊',
    '🐻',
    '🐼',
    '🐨',
    '🐯',
    '🦁',
    '🐮',
    '🐷',
    '🐸',
    '🐵',
    '🐔',
    '🐧',
    '🐦',
    '🦉',
    '🦄',
    '🐝',
    '🦋',
    '🐞',
    '🐢',
    '🐍',
    '🐙',
    '🦑',
    '🦀',
    '🐠',
    '🐟',
    '🐡',
    '🐬',
    '🦈',
    '🐳',
    '🐋',
  ],
  pet: ['🐶', '🐱', '🐭', '🐹', '🐰', '🐦', '🐠', '🐢'],
  rodent: ['🐀', '🐁', '🐭', '🐹', '🐿️', '🦫'],
  rat: ['🐀', '🐁', '🐭'],
  mouse: ['🐁', '🐭', '🐀'],
  mammal: [
    '🐶',
    '🐱',
    '🐭',
    '🐹',
    '🐰',
    '🦊',
    '🐻',
    '🐼',
    '🐨',
    '🐯',
    '🦁',
    '🐮',
    '🐷',
    '🐵',
    '🦄',
    '🐘',
    '🦒',
    '🦛',
    '🦏',
    '🐪',
    '🐫',
    '🦘',
    '🦥',
    '🦦',
    '🦨',
    '🦡',
    '🦫',
  ],
  bird: ['🐔', '🐤', '🐣', '🐥', '🐦', '🦅', '🦆', '🦉', '🦇', '🦜', '🦢', '🦩', '🕊️'],
  fish: ['🐟', '🐠', '🐡', '🦈', '🐬', '🐳', '🐋', '🦭', '🐙', '🦑', '🦀', '🦞', '🦐'],
  insect: ['🐝', '🪲', '🪳', '🦋', '🐛', '🐜', '🐞', '🕷️', '🦂', '🪰', '🪱'],
};

const CUSTOM_ENTITY_ICON_TERM_SYNONYMS = {
  mice: ['mouse', 'rodent', 'rat', 'animal'],
  mouse: ['rodent', 'rat', 'mice', 'animal', 'pet'],
  rat: ['rodent', 'mouse', 'mice', 'animal'],
  rodent: ['mouse', 'rat', 'hamster', 'animal'],
  hamster: ['rodent', 'mouse', 'animal', 'pet'],
  squirrel: ['rodent', 'animal'],
  beaver: ['rodent', 'animal'],
  pet: ['animal'],
  creature: ['animal'],
  fauna: ['animal'],
  wildlife: ['animal', 'wild'],
  birds: ['bird', 'animal'],
  fishes: ['fish', 'animal'],
  bugs: ['insect', 'animal'],
  insects: ['insect', 'animal'],
};

const CUSTOM_ENTITY_ICON_GROUP_ALIASES = buildCustomEntityIconGroupAliases();

// The icons and their search words, for the language in customEntityIconChoicesLanguage. The icon
// list itself (customEntityIconCatalog) is checked against the computer's fonts once; only the
// words change with the language.
let customEntityIconChoices = null;

let customEntityIconChoicesLanguage = null;

let customEntityIconChoicesPromise = null;

// Set while a language's emoji names failed to load. The catalog is used without them, and the next
// load or picker asks for them again; until then a failed chunk counted as loaded for good.
let customEntityIconNamesMissing = false;

// The pickers that have asked once for names that failed to load, so a failure is not retried on
// every keystroke.
const customEntityIconPickersAskedForNames = new WeakSet();

let customEntityIconCatalog = null;

let rgiEmojiDataCache = null;

function countIconGraphemes(value) {
  if (!value || typeof value !== 'string') return 0;
  if (ICON_GRAPHEME_SEGMENTER) {
    let count = 0;
    for (const _segment of ICON_GRAPHEME_SEGMENTER.segment(value)) {
      count += 1;
      if (count > 1) break;
    }
    return count;
  }
  return Array.from(value).length;
}

function normalizeCustomEntityIcon(icon) {
  if (typeof icon !== 'string') return null;
  const trimmed = icon.trim();
  if (!trimmed) return null;
  return countIconGraphemes(trimmed) === 1 ? trimmed : null;
}

function stripEmojiVariationSelectors(value) {
  return String(value || '').replace(/\uFE0F/g, '');
}

function getIconCodepointTerms(icon) {
  const codepoints = Array.from(String(icon || '')).map((char) => char.codePointAt(0).toString(16));
  if (!codepoints.length) return [];
  const perCodepoint = codepoints.flatMap((cp) => [cp, `u+${cp}`]);
  return [...perCodepoint, codepoints.join('-')];
}

// Letters, numbers and the combining marks inside words stay in a search token, in every script;
// only punctuation is dropped. An ASCII-only filter made a Chinese, Arabic or accented query
// vanish, and an empty query matches every icon. Accents fold away like in every other search, but
// Hindi vowel signs do not: "कुत्ता" stays one word.
function normalizeEmojiSearchToken(term) {
  return foldSearchMarks(term)
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}+#_-]+/gu, '');
}

function stemEmojiSearchToken(term) {
  if (term.length < 4) return term;
  if (term.endsWith('ies') && term.length > 4) return `${term.slice(0, -3)}y`;
  if (term.endsWith('ing') && term.length > 5) return term.slice(0, -3);
  if (term.endsWith('ed') && term.length > 4) return term.slice(0, -2);
  if (term.endsWith('es') && term.length > 4) return term.slice(0, -2);
  if (term.endsWith('s') && term.length > 3) return term.slice(0, -1);
  return term;
}

function tokenizeEmojiSearchInput(value) {
  return String(value || '')
    .toLowerCase()
    .split(/[\s,./\\|:;()[\]{}"'`~!?@%^&*+=<>]+/)
    .map(normalizeEmojiSearchToken)
    .filter(Boolean)
    .map((token) => {
      const stemmed = stemEmojiSearchToken(token);
      return stemmed || token;
    });
}

// A word as typed and its stem, and with `related` the words it stands for ("mice" for "mouse").
function expandEmojiSearchToken(token, { related = true } = {}) {
  const normalized = normalizeEmojiSearchToken(token);
  if (!normalized) return [];

  const expanded = new Set([normalized]);
  const stemmed = stemEmojiSearchToken(normalized);
  if (stemmed) expanded.add(stemmed);
  if (!related) return Array.from(expanded);

  const mapped =
    CUSTOM_ENTITY_ICON_TERM_SYNONYMS[normalized] || CUSTOM_ENTITY_ICON_TERM_SYNONYMS[stemmed] || [];
  mapped.forEach((term) => {
    const normalizedTerm = normalizeEmojiSearchToken(term);
    if (!normalizedTerm) return;
    expanded.add(normalizedTerm);
    const stemmedTerm = stemEmojiSearchToken(normalizedTerm);
    if (stemmedTerm) expanded.add(stemmedTerm);
  });

  return Array.from(expanded);
}

function buildEmojiSearchAlternativeGroups(filterValue, options) {
  return tokenizeEmojiSearchInput(filterValue)
    .map((token) => expandEmojiSearchToken(token, options))
    .filter((group) => group.length > 0);
}

function isNearMatchByEditDistance(left, right) {
  const a = String(left || '');
  const b = String(right || '');
  if (!a || !b) return false;

  if (a === b) return true;
  // A short word inside a long one ("tv" in "activity") is not a near match: a word found inside
  // another is the exact search's to rank, not a spelling slip. A slip is one letter, or two in a
  // long word, and not the first letter, which is rarely the one mistyped. Any looser and the names
  // of four thousand emoji always hold a word close enough: "offline" found "office" and "feline".
  if (a[0] !== b[0]) return false;
  const maxDistance = Math.min(a.length, b.length) < 8 ? 1 : 2;
  if (Math.abs(a.length - b.length) > maxDistance) return false;

  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);

  for (let j = 0; j <= b.length; j += 1) prev[j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    curr[0] = i;
    let minInRow = curr[0];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = value;
      if (value < minInRow) minInRow = value;
    }
    if (minInRow > maxDistance) return false;
    for (let j = 0; j <= b.length; j += 1) prev[j] = curr[j];
  }

  return prev[b.length] <= maxDistance;
}

function choiceMatchesAlternativeGroup(choice, alternatives, allowFuzzy = false) {
  if (!choice || !Array.isArray(choice.searchTerms) || !alternatives.length) return false;
  return alternatives.some((term) =>
    choice.searchTerms.some((choiceTerm) => {
      if (choiceTerm.includes(term)) return true;
      // Short words are too close to everything for an edit distance to mean anything.
      return allowFuzzy && term.length >= 4 ? isNearMatchByEditDistance(choiceTerm, term) : false;
    })
  );
}

function buildCustomEntityIconGroupAliases() {
  return Object.entries(CUSTOM_ENTITY_ICON_KEYWORD_GROUPS).reduce((acc, [keyword, icons]) => {
    if (!Array.isArray(icons)) return acc;
    const normalizedKeyword = normalizeEmojiSearchToken(keyword);
    if (!normalizedKeyword) return acc;

    icons.forEach((icon) => {
      const normalizedIcon = normalizeCustomEntityIcon(icon);
      if (!normalizedIcon) return;
      if (!acc[normalizedIcon]) acc[normalizedIcon] = new Set();
      acc[normalizedIcon].add(normalizedKeyword);
      const stemmed = stemEmojiSearchToken(normalizedKeyword);
      if (stemmed && stemmed !== normalizedKeyword) {
        acc[normalizedIcon].add(stemmed);
      }
    });

    return acc;
  }, {});
}

function getCustomEntityIconSearchAliases(icon) {
  const stripped = stripEmojiVariationSelectors(icon);
  const directAliases =
    CUSTOM_ENTITY_ICON_SEARCH_ALIASES[icon] || CUSTOM_ENTITY_ICON_SEARCH_ALIASES[stripped] || [];
  const groupedAliases = Array.from(
    CUSTOM_ENTITY_ICON_GROUP_ALIASES[icon] || CUSTOM_ENTITY_ICON_GROUP_ALIASES[stripped] || []
  );
  return Array.from(new Set([...directAliases, ...groupedAliases]));
}

// Chinese and Japanese are written without spaces, so a single character is a word and a word is
// found inside a longer one ("灯" in "电灯泡", light bulb).
const UNSPACED_SCRIPT_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

// The words an icon is found by, folded and stemmed like a query: whole names and keywords are cut
// into words (a hyphenated one also into its parts, so "eyes" finds "heart-eyes"), and a code point
// is a word of its own.
function addCustomEntityIconSearchWords(searchTerms, phrases) {
  phrases.forEach((phrase) => {
    const rawTerm = String(phrase || '').toLowerCase();
    if (!rawTerm) return;
    const tokens = tokenizeEmojiSearchInput(rawTerm);
    tokens.forEach((token) => {
      const parts = token.includes('-') ? [token, ...token.split('-')] : [token];
      parts.forEach((part) => {
        if (part.length < 2 && !UNSPACED_SCRIPT_PATTERN.test(part)) return;
        searchTerms.add(part);
        const stemmed = stemEmojiSearchToken(part);
        if (stemmed) searchTerms.add(stemmed);
      });
    });
  });
  return searchTerms;
}

// Skin tones, joined people and objects (family, profession), flags and their tag sequences are
// about three quarters of the emoji list and near-duplicates of one another. They stay findable by
// searching and by pasting, but the list a person scrolls through does not open with them.
const ICON_VARIANT_PATTERN = /[\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\u{E0020}-\u{E007F}]|\u200D/u;

const SKIN_TONE_PATTERN = /[\u{1F3FB}-\u{1F3FF}]/u;

function isCustomEntityIconVariant(icon) {
  return ICON_VARIANT_PATTERN.test(icon);
}

// The icons in the order the picker lists them, each checked once against the computer's fonts.
function buildCustomEntityIconCatalog(rgiEmojiData) {
  // The icons made for the home first, in the order they were written, then the rest of Unicode's
  // emoji. A sorted catalogue opened on copyright signs and keycap digits.
  const curatedIcons = new Set(CUSTOM_ENTITY_ICON_FALLBACKS);

  Object.values(CUSTOM_ENTITY_ICON_KEYWORD_GROUPS).forEach((icons) => {
    (Array.isArray(icons) ? icons : []).forEach((icon) => {
      const normalized = normalizeCustomEntityIcon(icon);
      if (normalized) curatedIcons.add(normalized);
    });
  });

  // An emoji the computer's fonts cannot draw would be an empty box here and on the saved tile.
  // Only the list a person scrolls through is checked: the variants are three quarters of the
  // emoji and cost three quarters of the check, and they are only ever found by searching.
  const isDrawn = createEmojiSupportCheck(getComputedStyle(document.body).fontFamily || undefined);
  const otherIcons = new Set();
  const addOther = (icon) => {
    const normalized = normalizeCustomEntityIcon(icon);
    if (!normalized || curatedIcons.has(normalized)) return;
    if (isCustomEntityIconVariant(normalized) || isDrawn(normalized)) otherIcons.add(normalized);
  };
  if (Array.isArray(rgiEmojiData?.strings)) rgiEmojiData.strings.forEach(addOther);

  if (rgiEmojiData?.characters && typeof rgiEmojiData.characters.toArray === 'function') {
    rgiEmojiData.characters.toArray().forEach((codepoint) => {
      // Digits, # and * are only emoji as part of a keycap sequence, which the strings carry.
      if (!Number.isInteger(codepoint) || codepoint < 0x80) return;
      addOther(String.fromCodePoint(codepoint));
    });
  }

  // Unicode order keeps the neighbours together (faces, animals, food, travel).
  const byCodepoint = (a, b) => a.codePointAt(0) - b.codePointAt(0) || (a < b ? -1 : a > b ? 1 : 0);
  return [...curatedIcons, ...[...otherIcons].sort(byCodepoint)].map((icon) => ({
    icon,
    variant: !curatedIcons.has(icon) && isCustomEntityIconVariant(icon),
  }));
}

/**
 * The catalog with what each icon is called and found by. `describers` look an icon up in CLDR's
 * names, the interface's language first; the first one that knows the icon names it.
 */
function buildCustomEntityIconChoices(catalog, describers = []) {
  return catalog.map(({ icon, variant }, order) => {
    const stripped = stripEmojiVariationSelectors(icon);
    const aliases = getCustomEntityIconSearchAliases(icon);
    const codepointTerms = getIconCodepointTerms(icon);
    const names = describers.map((describe) => describe(icon)).filter(Boolean);
    const searchTerms = addCustomEntityIconSearchWords(new Set(), [
      ...aliases,
      ...names.flatMap((entry) => entry.words),
    ]);
    const toneTerms = addCustomEntityIconSearchWords(
      new Set(),
      names.flatMap((entry) => entry.toneWords)
    );

    return {
      icon,
      stripped,
      order,
      label: names[0]?.name || '',
      aliases,
      codepointTerms,
      searchTerms: Array.from(searchTerms),
      toneTerms: Array.from(toneTerms),
      variant,
      toned: SKIN_TONE_PATTERN.test(icon),
    };
  });
}

// English as well as the interface's language: the words written into this file are English, and
// so are most guides and forum posts people copy names from. Each language stands on its own, so
// the English names still come when the German ones fail to load. `complete` says whether all did.
async function loadCustomEntityIconDescribers(language) {
  const languages = [...new Set([language, 'en'])];
  const results = await Promise.allSettled(languages.map((code) => loadEmojiNames(code)));
  const failed = results.filter((result) => result.status === 'rejected');
  // The picker still works by the names that did load, the English words above and pasting.
  failed.forEach((result) => log.warn('Could not load the emoji names:', result.reason));
  return {
    describers: results
      .filter((result) => result.status === 'fulfilled' && result.value)
      .map((result) => result.value),
    complete: failed.length === 0,
  };
}

function getCustomEntityIconNameLanguage() {
  return getEmojiNameLanguage(getLocaleState().activeLocale) || 'en';
}

function isCustomEntityIconCatalogCurrent() {
  return (
    Array.isArray(customEntityIconChoices) &&
    customEntityIconChoicesLanguage === getCustomEntityIconNameLanguage()
  );
}

async function ensureCustomEntityIconChoicesLoaded() {
  if (isCustomEntityIconCatalogCurrent() && !customEntityIconNamesMissing) {
    return customEntityIconChoices;
  }
  if (customEntityIconChoicesPromise) {
    return customEntityIconChoicesPromise;
  }

  const language = getCustomEntityIconNameLanguage();
  customEntityIconChoicesPromise = (async () => {
    if (!rgiEmojiDataCache) {
      const rgiEmojiDataModule =
        await import('regenerate-unicode-properties/Property_of_Strings/RGI_Emoji.js');
      rgiEmojiDataCache = rgiEmojiDataModule?.default || rgiEmojiDataModule;
    }
    if (!customEntityIconCatalog) {
      customEntityIconCatalog = buildCustomEntityIconCatalog(rgiEmojiDataCache);
    }

    const { describers, complete } = await loadCustomEntityIconDescribers(language);
    customEntityIconChoices = buildCustomEntityIconChoices(customEntityIconCatalog, describers);
    customEntityIconChoicesLanguage = language;
    customEntityIconNamesMissing = !complete;
    return customEntityIconChoices;
  })();

  try {
    return await customEntityIconChoicesPromise;
  } finally {
    customEntityIconChoicesPromise = null;
  }
}

// How well a query word matches an icon's words: 3 when it is one of them, 2 when one starts with
// it, 1 when it is inside one. A word of fewer than four letters only counts whole unless
// `relaxed`: "car" found "card", "carrot" and "cartwheel" and buried the cars. Inside a word only
// counts from five letters ("Lampe" in "Taschenlampe"), or in a script written without spaces.
function getEmojiWordMatchLevel(terms, word, relaxed) {
  const unspaced = UNSPACED_SCRIPT_PATTERN.test(word);
  const wholeOnly = word.length < 4 && !unspaced && !relaxed;
  const inside = word.length >= 5 || unspaced;
  let level = 0;
  for (const term of terms) {
    if (term === word) return 3;
    if (wholeOnly) continue;
    if (term.startsWith(word)) level = 2;
    else if (level < 1 && inside && term.includes(word)) level = 1;
  }
  return level;
}

/**
 * The sum of how well each query word (with its synonyms) matches, or 0 when one does not. A
 * skin-tone variant has to be asked for by its tone as well as by what it shows: "thumbs up" finds
 * one thumb rather than six, and "thumbs up dark" finds the dark one.
 */
function scoreCustomEntityIconChoice(choice, groups, relaxed) {
  let score = 0;
  let matchedWhat = false;
  let matchedTone = false;
  for (const group of groups) {
    let what = 0;
    let tone = 0;
    for (const word of group) {
      what = Math.max(what, getEmojiWordMatchLevel(choice.searchTerms, word, relaxed));
      if (choice.toned)
        tone = Math.max(tone, getEmojiWordMatchLevel(choice.toneTerms, word, relaxed));
    }
    if (!what && !tone) return 0;
    matchedWhat ||= what > 0;
    matchedTone ||= tone > 0;
    score += Math.max(what, tone);
  }
  return choice.toned && !(matchedWhat && matchedTone) ? 0 : score;
}

// A code point, as written in a character table: "U+1F600", or four hex digits or more ("1f600",
// "2764"). A word made of the letters a to f ("bed", "cafe") has no digit and is not one, and a
// lone "1" would be part of every emoji's code point.
const CODEPOINT_QUERY_PATTERN = /^(?:u\+[0-9a-f]+|(?=[0-9a-f]*\d)[0-9a-f]{4,})$/;

function matchesCustomEntityIconText(choice, rawFilter) {
  const pasted = stripEmojiVariationSelectors(rawFilter);
  if (pasted && (choice.icon.includes(rawFilter) || choice.stripped.includes(pasted))) return true;
  return (
    CODEPOINT_QUERY_PATTERN.test(rawFilter) &&
    choice.codepointTerms.some((term) => term.includes(rawFilter))
  );
}

// Best match first; then the icons the picker lists before the variants; then catalog order.
function rankCustomEntityIconMatches(matches) {
  return matches
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(a.choice.variant) - Number(b.choice.variant) ||
        a.choice.order - b.choice.order
    )
    .map(({ choice }) => choice);
}

function getFilteredCustomEntityIconChoices(filterValue = '') {
  const choices = Array.isArray(customEntityIconChoices) ? customEntityIconChoices : [];
  if (!choices.length) return [];

  const rawFilter = String(filterValue || '')
    .trim()
    .toLowerCase();
  if (!rawFilter) return choices.filter((choice) => !choice.variant);

  // A pasted emoji or a code point finds itself even though it has no letters to make a word of.
  const textMatches = choices.filter((choice) => matchesCustomEntityIconText(choice, rawFilter));
  const alternativeGroups = buildEmojiSearchAlternativeGroups(rawFilter);
  // A query with nothing to search by matches nothing, not everything.
  if (!alternativeGroups.length) return textMatches;

  const textMatched = new Set(textMatches);
  const scoreAll = (groups, relaxed) =>
    choices
      .filter((choice) => !textMatched.has(choice))
      .map((choice) => ({ choice, score: scoreCustomEntityIconChoice(choice, groups, relaxed) }))
      .filter(({ score }) => score > 0);
  // The words as typed first; the words they stand for only when those find nothing, since "rat"
  // standing for "animal" listed every animal; and short words from their start only after that.
  const typedGroups = buildEmojiSearchAlternativeGroups(rawFilter, { related: false });
  const passes = [
    [typedGroups, false],
    [alternativeGroups, false],
    [alternativeGroups, true],
  ];
  for (const [groups, relaxed] of passes) {
    const wordMatches = scoreAll(groups, relaxed);
    if (wordMatches.length) return [...textMatches, ...rankCustomEntityIconMatches(wordMatches)];
  }
  if (textMatches.length) return textMatches;

  // Fallback: a near spelling ("televison") when nothing matches as typed.
  return choices.filter(
    (choice) =>
      !choice.toned &&
      alternativeGroups.every((group) => choiceMatchesAlternativeGroup(choice, group, true))
  );
}

export {
  customEntityIconNamesMissing,
  customEntityIconPickersAskedForNames,
  normalizeCustomEntityIcon,
  isCustomEntityIconCatalogCurrent,
  ensureCustomEntityIconChoicesLoaded,
  getFilteredCustomEntityIconChoices,
};
