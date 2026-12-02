import { t } from './i18n.js';

const HOME_ASSISTANT_TOKEN_PLACEHOLDER = 'YOUR_LONG_LIVED_ACCESS_TOKEN';
const URL_PLACEHOLDER_VALUES = new Set(['YOUR_HOME_ASSISTANT_URL', 'HOME_ASSISTANT_URL']);

function normalizePlaceholderValue(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isPlaceholderOrEmptyValue(value, placeholders = []) {
  const normalized = normalizePlaceholderValue(value);
  if (!normalized) return true;
  return placeholders.includes(normalized) || URL_PLACEHOLDER_VALUES.has(normalized);
}

function isPlaceholderOrEmptyToken(token) {
  return isPlaceholderOrEmptyValue(token, [HOME_ASSISTANT_TOKEN_PLACEHOLDER]);
}

function normalizeBaseUrl(rawUrl) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed || URL_PLACEHOLDER_VALUES.has(trimmed)) return null;

  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return null;
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  // Chromium's URL parser percent-encodes spaces and other characters no host name can contain
  // ("ha local" becomes "ha%20local") instead of rejecting them. Accept only real host names
  // (letters, digits, dots, hyphens, underscores; international names arrive as punycode) and
  // bracketed IPv6 addresses.
  if (!/^(?:[a-z0-9_.-]+|\[[0-9a-f:.]+\])$/i.test(parsed.hostname)) return null;
  return parsed.origin.replace(/\/+$/, '');
}

function isConfigured(config) {
  const homeAssistant = config?.homeAssistant || {};
  return !!normalizeBaseUrl(homeAssistant.url) && !isPlaceholderOrEmptyToken(homeAssistant.token);
}

// Which server and which sign-in the widget talks to. An OAuth access token is replaced every
// half hour under the same authorization, so it is not part of the identity; a legacy token is
// the sign-in itself. Only an identity change means a different connection.
function getConnectionIdentity(config) {
  const homeAssistant = config?.homeAssistant || {};
  const auth =
    homeAssistant.authMethod === 'oauth'
      ? ['oauth', homeAssistant.oauthAuthorizationId || '']
      : ['token', homeAssistant.token || ''];
  return JSON.stringify([homeAssistant.url || '', ...auth]);
}

// Starts browser authorization and throws its failure with the main-process result attached
// (error.result.code), which the preload bridge cannot carry on a thrown error.
async function startHomeAssistantPairing(api, url) {
  const result = await api.startHomeAssistantOAuth(url);
  if (result?.success === false) {
    const error = new Error(result.error || t('Home Assistant authorization failed'));
    error.result = result;
    throw error;
  }
  return result;
}

// Pairing failures that are ordinary outcomes (declined, canceled, an old browser tab, a mistyped
// or unreachable server) rather than faults; callers log them as warnings.
const EXPECTED_PAIRING_FAILURE_CODES = new Set([
  'OAUTH_AUTHORIZATION_CANCELED',
  'OAUTH_AUTHORIZATION_DECLINED',
  'OAUTH_AUTHORIZATION_TIMEOUT',
  'OAUTH_INVALID_URL',
  'OAUTH_SERVER_UNREACHABLE',
  'OAUTH_SERVER_NOT_HOME_ASSISTANT',
  'OAUTH_SERVER_CERTIFICATE_UNTRUSTED',
  'OAUTH_SERVER_NEEDS_HTTPS',
  'OAUTH_SERVER_NEEDS_HTTP',
  'OAUTH_SERVER_TLS_FAILED',
  'OAUTH_TOKEN_NOT_HOME_ASSISTANT',
  'OAUTH_STATE_MISMATCH',
  'OAUTH_TOKEN_NETWORK',
  'OAUTH_TOKEN_TIMEOUT',
]);

function isExpectedPairingFailure(error) {
  return EXPECTED_PAIRING_FAILURE_CODES.has(error?.result?.code);
}

function buildHomeAssistantPathUrl(baseUrl, path) {
  const normalizedBase = normalizeBaseUrl(baseUrl);
  if (!normalizedBase) return null;
  const normalizedPath = typeof path === 'string' && path.startsWith('/') ? path : `/${path || ''}`;
  return `${normalizedBase}${normalizedPath}`;
}

function classifyConnectionError(error) {
  const status = Number(error?.status || error?.statusCode || 0);
  const code = String(error?.code || error?.error || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();

  if (code === 'invalid-url' || message.includes('invalid url')) return 'invalid-url';
  if (code === 'auth-failed' || status === 401 || status === 403) return 'auth-failed';
  if (
    code === 'unreachable' ||
    code.includes('timeout') ||
    code.includes('econn') ||
    message.includes('timeout') ||
    message.includes('network') ||
    message.includes('unreachable') ||
    message.includes('failed to fetch')
  ) {
    return 'unreachable';
  }
  return 'unreachable';
}

export {
  HOME_ASSISTANT_TOKEN_PLACEHOLDER,
  normalizeBaseUrl,
  isConfigured,
  isPlaceholderOrEmptyToken,
  getConnectionIdentity,
  startHomeAssistantPairing,
  isExpectedPairingFailure,
  buildHomeAssistantPathUrl,
  classifyConnectionError,
};
