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
});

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
  classifyNetworkFailure,
  isAuthProvidersAnswer,
  isAuthProvidersUrl,
  isHttpsUrl,
  withOtherScheme,
};
