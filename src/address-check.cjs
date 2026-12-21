/* global URL */

'use strict';

/**
 * The Address check: what is known about a Home Assistant address before the browser opens to sign
 * in, and why it failed when it did. The main process runs the check (ha-oauth.cjs); the wizard and
 * Settings turn its codes into words (connection-status.js), so both say the same thing about the
 * same problem.
 */

// The ways the check can end other than finding Home Assistant. Each is an OAuth error code, like
// the other pairing failures, so it travels to the renderer the same way.
const ADDRESS_CHECK_CODES = Object.freeze({
  // Nothing answered: wrong host or port, the server is off, or the request timed out.
  unreachable: 'OAUTH_SERVER_UNREACHABLE',
  // Something answered, but not as Home Assistant: a router page or another web server.
  notHomeAssistant: 'OAUTH_SERVER_NOT_HOME_ASSISTANT',
  // Home Assistant (or whatever is there) has a certificate this computer does not trust.
  certificateUntrusted: 'OAUTH_SERVER_CERTIFICATE_UNTRUSTED',
  // http:// was typed for a port that only speaks https.
  needsHttps: 'OAUTH_SERVER_NEEDS_HTTPS',
  // https:// was typed for a port that only speaks plain http.
  needsHttp: 'OAUTH_SERVER_NEEDS_HTTP',
  // The secure connection failed for some other reason.
  secureConnectionFailed: 'OAUTH_SERVER_TLS_FAILED',
  // The address redirected to another host, and what answered there is not Home Assistant: an
  // access gateway's sign-in page (Cloudflare Access, for one) or a proxy in front of it.
  answeredByGateway: 'OAUTH_SERVER_ANSWERED_BY_GATEWAY',
  // Nothing answered with port 8123 or without it (see withOtherHomeAssistantPort).
  unreachableOnBothPorts: 'OAUTH_SERVER_UNREACHABLE_BOTH_PORTS',
});

// The port Home Assistant has always listened on, and still does in a container and on every
// install set up before 2026.8. Home Assistant OS installed since then answers on the scheme's own
// port (80) instead, unless something else had it.
const HOME_ASSISTANT_PORT = 8123;

// Values that stand for "no address yet" in example and older config files.
const PLACEHOLDER_ADDRESSES = new Set(['YOUR_HOME_ASSISTANT_URL', 'HOME_ASSISTANT_URL']);

// Home Assistant Cloud's remote access addresses, which only speak https.
const NABU_CASA_HOST = /\.ui\.nabu\.casa$/i;

/**
 * The origin (scheme, host and port) the app uses for a typed Home Assistant address, or null
 * when it cannot be one. The one place an address is read, by the renderer and main alike, so an
 * address one of them takes is not refused by the other.
 *
 * Forgiving of what people type: no scheme means http (https for Nabu Casa's remote access), a
 * pasted dashboard path is dropped, "http:/host" and "http//host" are repaired rather than read
 * as a host named "http", a bare IPv6 address is put in brackets, and any user name or password
 * in it is dropped (the origin never carries them). Refuses other schemes and hosts no server can
 * have.
 *
 * @param {unknown} rawUrl
 * @returns {string | null}
 */
function normalizeAddress(rawUrl) {
  let typed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!typed || PLACEHOLDER_ADDRESSES.has(typed)) return null;

  // "http:/host", "http:host", "http:///host" and "http//host" all mean "http://host".
  typed = typed.replace(/^(https?)(?::\/*|\/{2,})/i, '$1://');
  const schemeMatch = /^([a-z][a-z0-9+.-]*):\/\//i.exec(typed);
  if (schemeMatch && !/^https?$/i.test(schemeMatch[1])) return null;

  const rest = schemeMatch ? typed.slice(schemeMatch[0].length) : typed;
  const hostEnd = rest.search(/[/?#]/);
  let authority = hostEnd === -1 ? rest : rest.slice(0, hostEnd);
  const path = hostEnd === -1 ? '' : rest.slice(hostEnd);
  // Two or more colons and no brackets: a bare IPv6 address. Its last group cannot be told from
  // a port, so all of it is the address; the check tries Home Assistant's port when none is given.
  if ((authority.match(/:/g) || []).length >= 2 && /^[0-9a-f:.]+$/i.test(authority)) {
    authority = `[${authority}]`;
  }
  const scheme = schemeMatch
    ? schemeMatch[1].toLowerCase()
    : NABU_CASA_HOST.test(authority.replace(/:\d*$/, ''))
      ? 'https'
      : 'http';

  let parsed;
  try {
    parsed = new URL(`${scheme}://${authority}${path}`);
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

/**
 * The same address on Home Assistant's other usual port: 8123 when no port was given, none when
 * 8123 was, and '' for any other port, which was chosen on purpose. A normalized address has no
 * way to keep a typed :80 or :443 (its scheme's own port), so those count as no port. Tried once when the first
 * port finds nothing that is Home Assistant, since which one an install uses depends on its age
 * and kind, and the address people learnt may be the other one.
 *
 * @param {string} baseUrl A normalized address.
 * @returns {string}
 */
function withOtherHomeAssistantPort(baseUrl) {
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return '';
  }
  // Nabu Casa's remote access is always on https's own port.
  if (!/^https?:$/.test(parsed.protocol) || NABU_CASA_HOST.test(parsed.hostname)) return '';
  if (!parsed.port) return `${parsed.protocol}//${parsed.hostname}:${HOME_ASSISTANT_PORT}`;
  if (parsed.port === String(HOME_ASSISTANT_PORT)) return `${parsed.protocol}//${parsed.hostname}`;
  return '';
}

// Chromium's net errors after which the same host and port might answer with the other scheme: the
// connection was made, then dropped or answered with something that is not HTTP. Names that do not
// resolve, refused connections and timeouts say nothing listens there at all.
const DROPPED_CONNECTION =
  /ERR_(?:EMPTY_RESPONSE|CONNECTION_RESET|CONNECTION_CLOSED|INVALID_HTTP_RESPONSE|INVALID_RESPONSE)\b/i;

/**
 * Sorts a failed request's error text (Chromium's own name, such as
 * net::ERR_CERT_AUTHORITY_INVALID, or a message) into what can be done about it.
 *
 * @param {string} detail
 * @returns {'certificate' | 'secure-connection' | 'timeout' | 'dropped' | 'unreachable'}
 */
function classifyNetworkFailure(detail) {
  const text = String(detail || '');
  if (/ERR_CERT_|certificate/i.test(text)) return 'certificate';
  if (/ERR_SSL_|ERR_TLS_|\b(?:ssl|tls)\b/i.test(text)) return 'secure-connection';
  // "Request timed out" from the main process, net::ERR_CONNECTION_TIMED_OUT and net::ERR_TIMED_OUT.
  if (/time(?:d)?[\s_-]*out/i.test(text)) return 'timeout';
  if (DROPPED_CONNECTION.test(text)) return 'dropped';
  return 'unreachable';
}

/**
 * The same address with the other scheme (http <-> https), keeping the host and port, or '' when
 * the address has no web scheme or no explicit port. Without a port the other scheme would mean
 * another port (80 or 443), which is a different server, not a scheme typed wrong.
 *
 * @param {string} baseUrl
 * @returns {string}
 */
function withOtherScheme(baseUrl) {
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return '';
  }
  if (!parsed.port) return '';
  if (parsed.protocol === 'http:') return `https://${parsed.host}`;
  if (parsed.protocol === 'https:') return `http://${parsed.host}`;
  return '';
}

/** Whether an address is https. */
function isHttpsUrl(url) {
  return /^https:/i.test(String(url || ''));
}

/** Whether an address is Home Assistant's `/auth/providers` endpoint (where a redirect can end). */
function isAuthProvidersUrl(url) {
  return /\/auth\/providers\/?(?:[?#].*)?$/.test(String(url || ''));
}

/**
 * Whether a body is Home Assistant's answer to /auth/providers: JSON, an object (2023 and later),
 * a list (older releases) or the `onboarding_required` message of a server not yet set up.
 *
 * @param {string} body
 * @returns {boolean}
 */
function isAuthProvidersAnswer(body) {
  try {
    const parsed = JSON.parse(body);
    return !!parsed && typeof parsed === 'object';
  } catch {
    return false;
  }
}

module.exports = {
  ADDRESS_CHECK_CODES,
  HOME_ASSISTANT_PORT,
  PLACEHOLDER_ADDRESSES,
  classifyNetworkFailure,
  isAuthProvidersAnswer,
  isAuthProvidersUrl,
  isHttpsUrl,
  normalizeAddress,
  withOtherHomeAssistantPort,
  withOtherScheme,
};
