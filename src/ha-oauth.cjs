/* global console, Buffer, setTimeout, clearTimeout, queueMicrotask, URL, URLSearchParams, AbortController */

const fs = require('fs');
const http = require('http');
const path = require('path');
const nodeCrypto = require('crypto');
const { isRtlLocale } = require('../packages/widget-renderer/src/rtl-locales.cjs');
const {
  ADDRESS_CHECK_CODES,
  HOME_ASSISTANT_PORT,
  classifyNetworkFailure,
  isAuthProvidersAnswer,
  isAuthProvidersUrl,
  isHttpsUrl,
  normalizeAddress,
  withOtherHomeAssistantPort,
  withOtherScheme,
} = require('./address-check.cjs');

const OAUTH_CREDENTIALS_VERSION = 1;
const OAUTH_CREDENTIALS_FILE = 'home-assistant-oauth.json';
const OAUTH_CALLBACK_PATH = '/oauth/callback';
// Long enough to find the browser, sign in (with two-factor authentication) and approve.
const OAUTH_PAIRING_TIMEOUT_MS = 15 * 60 * 1000;
// How long an expired sign-in's listener stays to tell a late browser that it expired, rather than
// leaving it a connection error.
const OAUTH_EXPIRED_PAGE_MS = 60 * 60 * 1000;
// How long the browser may take to say it opened before the sign-in address is offered anyway.
const OAUTH_BROWSER_SLOW_MS = 3 * 1000;
const OAUTH_HTTP_TIMEOUT_MS = 15 * 1000;
const OAUTH_PROBE_TIMEOUT_MS = 8 * 1000;
const OAUTH_MAX_RESPONSE_BYTES = 64 * 1024;
const OAUTH_PROBE_MAX_REDIRECTS = 5;
// Chromium's error for a host name nothing resolves.
const UNKNOWN_HOST = /ERR_NAME_NOT_RESOLVED\b/i;

function createOAuthError(message, code, status = 0) {
  /** @type {Error & {code?: string, status?: number}} */
  const error = new Error(message);
  error.code = code;
  if (status) error.status = status;
  return error;
}

// One reading of a typed address for the whole app (see the Address check).
function normalizeHomeAssistantBaseUrl(rawUrl) {
  return normalizeAddress(rawUrl);
}

function isLoopbackOAuthClient(clientId, redirectUri) {
  try {
    const client = new URL(clientId);
    const redirect = new URL(redirectUri);
    const loopbackHosts = new Set(['127.0.0.1', '[::1]', 'localhost']);
    return (
      client.protocol === 'http:' &&
      loopbackHosts.has(client.hostname) &&
      client.origin === redirect.origin &&
      redirect.pathname === OAUTH_CALLBACK_PATH
    );
  } catch {
    return false;
  }
}

function buildAuthorizationUrl(baseUrl, clientId, redirectUri, state) {
  const authorizeUrl = new URL('/auth/authorize', `${baseUrl}/`);
  authorizeUrl.searchParams.set('client_id', clientId);
  authorizeUrl.searchParams.set('redirect_uri', redirectUri);
  authorizeUrl.searchParams.set('state', state);
  return authorizeUrl.toString();
}

function statesMatch(expected, received) {
  if (typeof expected !== 'string' || typeof received !== 'string') return false;
  const expectedBuffer = Buffer.from(expected);
  const receivedBuffer = Buffer.from(received);
  return (
    expectedBuffer.length === receivedBuffer.length &&
    nodeCrypto.timingSafeEqual(expectedBuffer, receivedBuffer)
  );
}

function escapeCallbackPageText(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]
  );
}

// Title and message are already translated; language packs are downloaded data, so escape them.
// The page says which language it is in and which way it reads, or an Arabic one would be laid
// out left to right, and it follows the browser's light or dark scheme rather than flashing white.
function sendCallbackPage(response, statusCode, title, message, locale = 'en') {
  const safeTitle = escapeCallbackPageText(title);
  const safeMessage = escapeCallbackPageText(message);
  const lang = escapeCallbackPageText(locale || 'en');
  const dir = isRtlLocale(locale) ? 'rtl' : 'ltr';
  const body = `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${safeTitle}</title></head><body style="font-family:system-ui,sans-serif;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>${safeTitle}</h1><p>${safeMessage}</p></body></html>`;
  response.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

async function authorizeWithLoopback({
  baseUrl,
  openExternal,
  exchangeCode,
  signal = /** @type {AbortSignal | null} */ (null),
  timeoutMs = OAUTH_PAIRING_TIMEOUT_MS,
  createServer = http.createServer,
  randomBytes = nodeCrypto.randomBytes,
  // Translates the browser pages shown after Home Assistant redirects back to the app, and says
  // which language they are in.
  translate: t = (text) => text,
  getLocale = () => 'en',
  // Told the sign-in address once the browser has been asked to open it, so the app can offer to
  // open it again or copy it.
  onBrowserOpened = /** @type {(url: string, info: {browserFailed?: boolean}) => void} */ (
    () => {}
  ),
  expiredPageMs = OAUTH_EXPIRED_PAGE_MS,
  log = console,
}) {
  const normalizedBaseUrl = normalizeHomeAssistantBaseUrl(baseUrl);
  if (!normalizedBaseUrl) {
    throw createOAuthError('Enter a valid Home Assistant URL', 'OAUTH_INVALID_URL');
  }
  if (typeof openExternal !== 'function' || typeof exchangeCode !== 'function') {
    throw new TypeError('OAuth browser and token exchange callbacks are required');
  }
  if (signal?.aborted) {
    throw createOAuthError(
      'Home Assistant authorization was canceled',
      'OAUTH_AUTHORIZATION_CANCELED'
    );
  }

  const state = randomBytes(32).toString('base64url');
  let settleCallback;
  let rejectCallback;
  let settled = false;
  let expired = false;
  // The browser's request that brought the code back. It is answered only once the code has been
  // exchanged and the connection saved, so the browser never says connected while the app failed.
  let waitingBrowser = null;
  const callbackPromise = new Promise((resolve, reject) => {
    settleCallback = resolve;
    rejectCallback = reject;
  });
  // Register a handler immediately so a fast callback cannot surface as an
  // unhandled rejection while the operating system is still opening a browser.
  callbackPromise.catch(() => {});

  // Cancelling settles the same way a rejected callback would, so the loopback
  // server is torn down by the shared cleanup path below.
  const onAbort = () => {
    if (settled) return;
    settled = true;
    rejectCallback(
      createOAuthError('Home Assistant authorization was canceled', 'OAUTH_AUTHORIZATION_CANCELED')
    );
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
    if (request.method !== 'GET' || requestUrl.pathname !== OAUTH_CALLBACK_PATH) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    const send = (status, title, message) =>
      sendCallbackPage(response, status, title, message, getLocale());
    if (expired) {
      send(
        410,
        t('This sign-in expired'),
        t('Return to HA Desktop Widget and choose Connect to start again.')
      );
      return;
    }
    if (settled) {
      send(409, t('Authorization already handled'), t('Return to the app.'));
      return;
    }

    // Anything on this machine can call the loopback address, so a request without
    // this authorization's state is turned away without ending the pairing it did
    // not start. The pairing still ends on its own timeout.
    const returnedState = requestUrl.searchParams.get('state') || '';
    if (!statesMatch(state, returnedState)) {
      send(
        400,
        t('Authorization rejected'),
        t('The authorization state did not match. Return to the app and try again.')
      );
      return;
    }
    settled = true;

    const oauthError = (
      requestUrl.searchParams.get('error_description') ||
      requestUrl.searchParams.get('error') ||
      ''
    )
      .trim()
      .slice(0, 512);
    if (oauthError) {
      send(400, t('Authorization declined'), t('Return to the app to try again.'));
      rejectCallback(createOAuthError(oauthError, 'OAUTH_AUTHORIZATION_DECLINED'));
      return;
    }

    const code = (requestUrl.searchParams.get('code') || '').trim();
    if (!code || code.length > 4096) {
      send(
        400,
        t('Authorization incomplete'),
        t('Home Assistant did not return a valid authorization code.')
      );
      rejectCallback(
        createOAuthError(
          'Home Assistant did not return an authorization code',
          'OAUTH_CODE_MISSING'
        )
      );
      return;
    }

    waitingBrowser = send;
    settleCallback(code);
  });
  const answerBrowser = (connected) => {
    const send = waitingBrowser;
    waitingBrowser = null;
    if (!send) return;
    if (connected) {
      send(
        200,
        t('HA Desktop Widget connected'),
        t('You can close this browser tab and return to the desktop app.')
      );
    } else {
      send(
        500,
        t('Sign-in did not finish'),
        t(
          'HA Desktop Widget could not finish connecting. Return to the app to see why, then try again.'
        )
      );
    }
  };

  try {
    await new Promise((resolve, reject) => {
      const onError = (error) => reject(error);
      server.once('error', onError);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', onError);
        resolve(undefined);
      });
    });
  } catch (error) {
    signal?.removeEventListener('abort', onAbort);
    throw error;
  }

  const address = server.address();
  if (!address || typeof address === 'string') {
    signal?.removeEventListener('abort', onAbort);
    server.close();
    throw createOAuthError('Could not open a local OAuth callback', 'OAUTH_CALLBACK_FAILED');
  }
  const callbackOrigin = `http://127.0.0.1:${address.port}`;
  const clientId = `${callbackOrigin}/`;
  const redirectUri = `${callbackOrigin}${OAUTH_CALLBACK_PATH}`;
  const authorizationUrl = buildAuthorizationUrl(normalizedBaseUrl, clientId, redirectUri, state);

  let timedOut = false;
  const timeoutId = setTimeout(() => {
    if (settled) return;
    settled = true;
    timedOut = true;
    rejectCallback(
      createOAuthError('Home Assistant authorization timed out', 'OAUTH_AUTHORIZATION_TIMEOUT')
    );
  }, timeoutMs);
  timeoutId.unref?.();
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let browserSlowTimer;

  try {
    // Not awaited before waiting for the code: an operating system that only resolves once the
    // browser is done must not hold up a callback that is waiting for its answer. Whether the
    // browser opened, failed to, or is still being asked after a few seconds, the sign-in address
    // is reported, so the person can open it again or copy it into a browser; the code can
    // still arrive from either until the pairing times out.
    let reported = false;
    const reportBrowser = (browserFailed) => {
      if (reported || settled) return;
      reported = true;
      clearTimeout(browserSlowTimer);
      onBrowserOpened(authorizationUrl, { browserFailed });
    };
    browserSlowTimer = setTimeout(() => reportBrowser(false), OAUTH_BROWSER_SLOW_MS);
    browserSlowTimer.unref?.();
    Promise.resolve()
      .then(() => openExternal(authorizationUrl))
      .then(
        () => reportBrowser(false),
        (error) => {
          log.warn?.('Could not open the browser for Home Assistant sign-in:', error?.message);
          reportBrowser(true);
        }
      );
    const code = await callbackPromise;
    const result = await exchangeCode({
      baseUrl: normalizedBaseUrl,
      clientId,
      redirectUri,
      code,
    });
    answerBrowser(true);
    return result;
  } finally {
    answerBrowser(false);
    clearTimeout(timeoutId);
    clearTimeout(browserSlowTimer);
    signal?.removeEventListener('abort', onAbort);
    if (timedOut && !signal?.aborted) {
      // A browser approved late gets a page saying the sign-in expired, not a connection error.
      expired = true;
      server.unref?.();
      setTimeout(() => {
        server.closeAllConnections?.();
        server.close();
      }, expiredPageMs).unref?.();
    } else {
      // A cancelled pairing may still hold an idle keep-alive socket, which would
      // otherwise keep server.close() from ever calling back.
      if (signal?.aborted) server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    }
  }
}

function requestFormWithElectronNet(electronNet, url, fields, timeoutMs = OAUTH_HTTP_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams(fields).toString();
    let completed = false;
    const request = electronNet.request({ method: 'POST', url, redirect: 'follow' });
    const finish = (error, result) => {
      if (completed) return;
      completed = true;
      clearTimeout(timeoutId);
      if (error) reject(error);
      else resolve(result);
    };
    const timeoutId = setTimeout(() => {
      try {
        request.abort();
      } catch {
        // The request may already have completed.
      }
      finish(createOAuthError('Home Assistant token request timed out', 'OAUTH_TOKEN_TIMEOUT'));
    }, timeoutMs);
    timeoutId.unref?.();

    request.setHeader('Content-Type', 'application/x-www-form-urlencoded;charset=UTF-8');
    request.setHeader('Accept', 'application/json');
    request.on('response', (response) => {
      const chunks = [];
      let receivedBytes = 0;
      response.on('data', (chunk) => {
        if (completed) return;
        const buffer = Buffer.from(chunk);
        receivedBytes += buffer.length;
        if (receivedBytes > OAUTH_MAX_RESPONSE_BYTES) {
          try {
            request.abort();
          } catch {
            // The request may already have completed.
          }
          finish(
            createOAuthError('Home Assistant token response was too large', 'OAUTH_TOKEN_RESPONSE')
          );
          return;
        }
        chunks.push(buffer);
      });
      response.on('end', () => {
        finish(null, {
          status: Number(response.statusCode || 0),
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    request.on('error', (error) => {
      finish(
        createOAuthError(
          error?.message || 'Home Assistant token request failed',
          'OAUTH_TOKEN_NETWORK'
        )
      );
    });
    try {
      request.write(body);
      request.end();
    } catch (error) {
      finish(createOAuthError(error?.message || String(error), 'OAUTH_TOKEN_NETWORK'));
    }
  });
}

/**
 * One request to `${baseUrl}/auth/providers`, which every Home Assistant answers with JSON before
 * anyone signs in: the list of login providers, or (on a server whose onboarding is not finished)
 * a 400 with an `onboarding_required` message. Redirects are followed and the address they end at
 * is reported, so sign-in can go straight there: a token request that is redirected arrives as a
 * GET and fails.
 *
 * @param {{ request: Function }} electronNet Electron's `net`.
 * @param {string} baseUrl
 * @param {{ signal: AbortSignal | null, timeoutMs: number }} options
 * @returns {Promise<
 *   | { kind: 'home-assistant', baseUrl: string }
 *   | { kind: 'not-home-assistant', status: number, finalUrl: string }
 *   | { kind: 'failure', reason: string, detail: string, finalUrl: string }
 * >} What was found; `reason` comes from classifyNetworkFailure. Rejects only when canceled.
 */
function requestAuthProviders(electronNet, baseUrl, { signal, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let completed = false;
    let request = null;
    let finalUrl = `${baseUrl}/auth/providers`;
    let redirects = 0;
    const abortRequest = () => {
      try {
        request?.abort();
      } catch {
        // The request may already have completed.
      }
    };
    const finish = (error, outcome) => {
      if (completed) return;
      completed = true;
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onAbort);
      abortRequest();
      if (error) reject(error);
      else resolve(outcome);
    };
    const onAbort = () =>
      finish(
        createOAuthError(
          'Home Assistant authorization was canceled',
          'OAUTH_AUTHORIZATION_CANCELED'
        )
      );
    const notHomeAssistant = (status) => ({ kind: 'not-home-assistant', status, finalUrl });
    const failed = (error, reason = classifyNetworkFailure(error?.message)) =>
      finish(null, { kind: 'failure', reason, detail: String(error?.message || ''), finalUrl });
    const timeoutId = setTimeout(
      () => failed(new Error('Request timed out'), 'timeout'),
      timeoutMs
    );
    timeoutId.unref?.();
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      request = electronNet.request({ method: 'GET', url: finalUrl, redirect: 'manual' });
      request.setHeader('Accept', 'application/json');
      request.on('redirect', (_status, _method, redirectUrl) => {
        redirects += 1;
        if (redirects > OAUTH_PROBE_MAX_REDIRECTS) {
          finish(null, notHomeAssistant(0));
          return;
        }
        finalUrl = String(redirectUrl || '');
        try {
          // In manual mode a redirect not followed straight away cancels the request.
          request.followRedirect();
        } catch {
          finish(null, notHomeAssistant(0));
        }
      });
      request.on('response', (response) => {
        const status = Number(response?.statusCode || 0);
        const chunks = [];
        let receivedBytes = 0;
        response.on('data', (chunk) => {
          if (completed) return;
          const buffer = Buffer.from(chunk);
          receivedBytes += buffer.length;
          // Home Assistant's answer is a few hundred bytes; anything this large is something else.
          if (receivedBytes > OAUTH_MAX_RESPONSE_BYTES) {
            finish(null, notHomeAssistant(status));
            return;
          }
          chunks.push(buffer);
        });
        response.on('end', () => {
          // JSON at any status: a server still being set up answers 400 with its reason, and the
          // browser then opens Home Assistant's own onboarding.
          if (!isAuthProvidersAnswer(Buffer.concat(chunks).toString('utf8'))) {
            finish(null, notHomeAssistant(status));
            return;
          }
          const finalBase = isAuthProvidersUrl(finalUrl)
            ? normalizeHomeAssistantBaseUrl(finalUrl)
            : null;
          finish(null, { kind: 'home-assistant', baseUrl: finalBase || baseUrl });
        });
        response.on('error', (error) => failed(error));
      });
      request.on('error', (error) => failed(error));
      request.end();
    } catch (error) {
      failed(error, 'unreachable');
    }
  });
}

/**
 * Whether a first attempt that failed this way could be the wrong scheme for a port that does
 * answer: http:// to a port that speaks only https drops the connection (or, behind some proxies,
 * answers 400), and https:// to a plain http port fails the secure handshake. Judged on the
 * address that failed, which after a redirect is not the one typed.
 *
 * @param {{ kind: string, reason?: string, status?: number, finalUrl: string }} outcome
 * @returns {boolean}
 */
function mightBeWrongScheme(outcome) {
  if (isHttpsUrl(outcome.finalUrl)) {
    return outcome.kind === 'failure' && outcome.reason === 'secure-connection';
  }
  return (
    (outcome.kind === 'failure' && outcome.reason === 'dropped') ||
    (outcome.kind === 'not-home-assistant' && outcome.status === 400)
  );
}

// Whether two addresses are on the same host: a redirect that leaves it before something that is
// not Home Assistant answers is a gateway in front of it, such as an access proxy's sign-in page.
function sameHost(a, b) {
  try {
    return new URL(a).hostname === new URL(b).hostname;
  } catch {
    return true;
  }
}

/**
 * Throws NEEDS_HTTPS or NEEDS_HTTP when a failed attempt looks like the wrong scheme and the other
 * scheme on the same host and port answers as Home Assistant (or, for https, with a certificate
 * problem, which still says the port speaks https). Returns when it does not.
 */
async function throwIfWrongScheme(electronNet, outcome, address, { signal, timeoutMs }) {
  const otherScheme = withOtherScheme(normalizeAddress(outcome.finalUrl) || address);
  if (!otherScheme || !mightBeWrongScheme(outcome)) return;
  const second = await requestAuthProviders(electronNet, otherScheme, { signal, timeoutMs });
  const toHttps = isHttpsUrl(otherScheme);
  const answers =
    second.kind === 'home-assistant' ||
    (toHttps && second.kind === 'failure' && second.reason === 'certificate');
  if (!answers) return;
  throw toHttps
    ? createOAuthError(
        'Home Assistant at that address uses https://',
        ADDRESS_CHECK_CODES.needsHttps
      )
    : createOAuthError(
        'Home Assistant at that address uses http://',
        ADDRESS_CHECK_CODES.needsHttp
      );
}

/** The error that says what a failed attempt at an address found. */
function describeOutcome(outcome, address) {
  if (outcome.kind === 'not-home-assistant') {
    return sameHost(outcome.finalUrl, address)
      ? createOAuthError(
          'Something answers at that address, but it is not Home Assistant',
          ADDRESS_CHECK_CODES.notHomeAssistant,
          outcome.status
        )
      : createOAuthError(
          `The address redirects to ${outcome.finalUrl}, which is not Home Assistant`,
          ADDRESS_CHECK_CODES.answeredByGateway,
          outcome.status
        );
  }
  if (outcome.reason === 'certificate') {
    return createOAuthError(outcome.detail, ADDRESS_CHECK_CODES.certificateUntrusted);
  }
  if (outcome.reason === 'secure-connection') {
    return createOAuthError(outcome.detail, ADDRESS_CHECK_CODES.secureConnectionFailed);
  }
  return createOAuthError(
    'Could not reach Home Assistant at that URL',
    ADDRESS_CHECK_CODES.unreachable
  );
}

function hasHomeAssistantPort(baseUrl) {
  try {
    return new URL(baseUrl).port === String(HOME_ASSISTANT_PORT);
  } catch {
    return false;
  }
}

/**
 * The Address check, made before a browser is opened: is Home Assistant at this address? A wrong
 * address would otherwise leave the user waiting out the whole pairing in a browser that can never
 * finish, so each way it can be wrong is told apart (see ADDRESS_CHECK_CODES).
 *
 * Home Assistant is on port 8123 or, on Home Assistant OS installed since 2026.8, on none at all.
 * When the port given (or not) finds nothing that is Home Assistant, the other is tried once, so
 * "192.168.1.10" finds 192.168.1.10:8123 and an old ":8123" habit finds a new install.
 *
 * @param {{ request: Function }} electronNet Electron's `net`.
 * @param {string} baseUrl A normalized address (scheme, host and port).
 * @param {{ signal?: AbortSignal | null, timeoutMs?: number }} [options] Each request gets its
 *   own `timeoutMs`. Further requests test the other scheme (only with a port) and the other
 *   port, so a check that finds nothing can take a few of them.
 * @returns {Promise<{ baseUrl: string }>} The address sign-in should use: where any redirects
 *   ended, which is the typed one when there were none, or the other port where Home Assistant
 *   was found there.
 */
async function checkHomeAssistantAddress(
  electronNet,
  baseUrl,
  { signal = null, timeoutMs = OAUTH_PROBE_TIMEOUT_MS } = {}
) {
  const options = { signal, timeoutMs };
  const first = await requestAuthProviders(electronNet, baseUrl, options);
  if (first.kind === 'home-assistant') return { baseUrl: first.baseUrl };
  await throwIfWrongScheme(electronNet, first, baseUrl, options);

  // The other port is worth a try unless the typed host answered in a way a port will not change:
  // a redirect to another host (a gateway decides there), a certificate or handshake failure
  // (something speaks https there, and is what to fix), or a name that does not resolve.
  const atOtherPort = withOtherHomeAssistantPort(baseUrl);
  const worthTryingPort =
    sameHost(first.finalUrl, baseUrl) &&
    (first.kind === 'not-home-assistant' ||
      (!['certificate', 'secure-connection'].includes(first.reason) &&
        !UNKNOWN_HOST.test(first.detail)));
  if (atOtherPort && worthTryingPort) {
    const onPort = await requestAuthProviders(electronNet, atOtherPort, options);
    if (onPort.kind === 'home-assistant') return { baseUrl: onPort.baseUrl };
    if (first.kind === 'failure') {
      if (onPort.kind === 'failure' && ['unreachable', 'timeout'].includes(onPort.reason)) {
        throw createOAuthError(
          `Could not reach Home Assistant at that URL, with or without port ${HOME_ASSISTANT_PORT}`,
          ADDRESS_CHECK_CODES.unreachableOnBothPorts
        );
      }
      // Port 8123 was typed and nothing answered there, and what answers without it is some other
      // web server (a router page, an ad blocker, a NAS). That is Home Assistant being down or
      // still starting far more often than a wrong address: "it isn't Home Assistant, check the
      // port" would send someone who typed the right port looking for another.
      if (onPort.kind === 'not-home-assistant' && hasHomeAssistantPort(baseUrl)) {
        throw describeOutcome(first, baseUrl);
      }
      // Nothing on the typed port, but something on the other: say what that is.
      await throwIfWrongScheme(electronNet, onPort, atOtherPort, options);
      throw describeOutcome(onPort, atOtherPort);
    }
  }
  throw describeOutcome(first, baseUrl);
}

function parseTokenResponse(response, { requireRefreshToken = false } = {}) {
  let parsed;
  try {
    parsed = JSON.parse(response?.body || '{}');
  } catch {
    // Not JSON at all: something in front of Home Assistant answered instead, such as an access
    // gateway's sign-in page or a redirect that turned the request into a GET.
    throw createOAuthError(
      'Home Assistant returned an invalid token response',
      'OAUTH_TOKEN_NOT_HOME_ASSISTANT'
    );
  }
  const status = Number(response?.status || 0);
  if (status < 200 || status >= 300) {
    const description = String(parsed?.error_description || parsed?.error || '')
      .trim()
      .slice(0, 512);
    const code = status === 400 ? 'OAUTH_INVALID_GRANT' : 'OAUTH_TOKEN_EXCHANGE_FAILED';
    throw createOAuthError(
      description || 'Home Assistant rejected the token request',
      code,
      status
    );
  }
  const accessToken = typeof parsed.access_token === 'string' ? parsed.access_token.trim() : '';
  const refreshToken = typeof parsed.refresh_token === 'string' ? parsed.refresh_token.trim() : '';
  const expiresIn = Number(parsed.expires_in);
  if (!accessToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    throw createOAuthError(
      'Home Assistant returned an incomplete token response',
      'OAUTH_TOKEN_RESPONSE'
    );
  }
  if (requireRefreshToken && !refreshToken) {
    throw createOAuthError('Home Assistant did not return a refresh token', 'OAUTH_TOKEN_RESPONSE');
  }
  return { accessToken, refreshToken, expiresIn };
}

class HomeAssistantOAuthClient {
  constructor({
    safeStorage,
    platform,
    userDataPath,
    openExternal,
    postForm,
    isSecureStorageAvailable,
    checkAddress = null,
    now = Date.now,
    log = console,
    translate = (text) => text,
    getLocale = () => 'en',
    // Told how a pairing is getting on, as { stage, authorizationUrl? }: 'checking-address', then
    // 'waiting-for-approval' once the browser was asked to open the sign-in address, then
    // 'finishing' once Home Assistant sent the browser back with a code.
    onPairingProgress = /** @type {(progress: {stage: string, authorizationUrl?: string, browserFailed?: boolean}) => void} */ (
      () => {}
    ),
    // The Unprotected sign-in (unprotected-sign-in.cjs), and whether this setup chose to keep its
    // sign-in there while no keyring is available. Without both, no keyring means nothing is kept.
    unprotectedSignIn = null,
    keepsSignInWithoutKeyring = () => false,
  }) {
    this.safeStorage = safeStorage;
    this.platform = platform;
    this.userDataPath = userDataPath;
    this.openExternal = openExternal;
    this.postForm = postForm;
    this.isSecureStorageAvailable = isSecureStorageAvailable;
    this.checkAddress = checkAddress;
    this.now = now;
    this.log = log;
    this.translate = translate;
    this.getLocale = getLocale;
    this.credentialsPath = path.join(userDataPath, OAUTH_CREDENTIALS_FILE);
    this.session = null;
    this.refreshPromise = null;
    this.pairingPromise = null;
    this.pairingController = null;
    this.pairingBaseUrl = null;
    this.pairingAuthorizationUrl = null;
    this.pairingProgress = null;
    this.onPairingProgress = onPairingProgress;
    this.unprotectedSignIn = unprotectedSignIn;
    this.keepsSignInWithoutKeyring = keepsSignInWithoutKeyring;
  }

  /**
   * Where the authorization is kept right now: 'keyring' (sealed by secure storage, in the
   * credentials file), or 'unprotected' when there is no keyring and this setup chose to keep its
   * sign-in anyway. Throws when there is no keyring and no such choice: nothing can be kept.
   *
   * @returns {'keyring' | 'unprotected'}
   */
  credentialsPlace() {
    if (this.isSecureStorageAvailable(this.safeStorage, this.platform)) return 'keyring';
    if (this.unprotectedSignIn && this.keepsSignInWithoutKeyring()) return 'unprotected';
    throw createOAuthError(
      'Secure credential storage is unavailable on this system',
      'OAUTH_SECURE_STORAGE_UNAVAILABLE'
    );
  }

  // The authorization in the Unprotected sign-in, or null when it holds none (or an access token).
  readUnprotectedCredentials() {
    const stored = this.unprotectedSignIn?.read();
    if (stored?.kind !== 'oauth') return null;
    const baseUrl = normalizeHomeAssistantBaseUrl(stored.baseUrl);
    if (!baseUrl || !isLoopbackOAuthClient(stored.clientId, stored.redirectUri)) {
      throw createOAuthError(
        'Saved Home Assistant authorization is invalid',
        'OAUTH_STORE_INVALID'
      );
    }
    return {
      baseUrl,
      clientId: stored.clientId,
      redirectUri: stored.redirectUri,
      refreshToken: stored.refreshToken,
    };
  }

  // Deletes the Unprotected sign-in if it holds an authorization. The copy is one nobody should
  // be left with by accident, so a failure to delete it is reported, not swallowed.
  forgetUnprotectedCredentials() {
    if (this.unprotectedSignIn?.read()?.kind !== 'oauth') return;
    try {
      this.unprotectedSignIn.clear();
    } catch (error) {
      throw createOAuthError(
        error?.message || 'Could not clear Home Assistant authorization',
        'OAUTH_STORE_CLEAR'
      );
    }
  }

  // A keyring is available and an authorization is still in the Unprotected sign-in, from a start
  // without one: seal it into the keyring, which deletes the unprotected copy. It is the one last
  // used, so it replaces an older sealed one. If it cannot be moved it stays for the next start,
  // and while the choice to keep it stands it is returned: it is still the authorization to use,
  // ahead of any older sealed one.
  adoptUnprotectedCredentials() {
    let unprotected;
    try {
      unprotected = this.readUnprotectedCredentials();
    } catch {
      // Not an authorization this app could have written: nothing to move, and nothing to keep.
      this.forgetUnprotectedCredentials();
      return null;
    }
    if (!unprotected) return null;
    try {
      this.writeCredentials(unprotected);
      return null;
    } catch (error) {
      this.log.warn?.(
        'Could not move the Home Assistant authorization into the keyring:',
        error?.message || error
      );
      return this.keepsSignInWithoutKeyring?.() ? unprotected : null;
    }
  }

  readCredentials() {
    if (this.credentialsPlace() === 'unprotected') return this.readUnprotectedCredentials();
    const notYetSealed = this.adoptUnprotectedCredentials();
    if (notYetSealed) return notYetSealed;
    let stored;
    try {
      stored = JSON.parse(fs.readFileSync(this.credentialsPath, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw createOAuthError(
        'Saved Home Assistant authorization is unreadable',
        'OAUTH_STORE_READ'
      );
    }
    const baseUrl = normalizeHomeAssistantBaseUrl(stored?.baseUrl);
    if (
      stored?.version !== OAUTH_CREDENTIALS_VERSION ||
      !baseUrl ||
      !isLoopbackOAuthClient(stored.clientId, stored.redirectUri) ||
      typeof stored.refreshTokenEncrypted !== 'string' ||
      !stored.refreshTokenEncrypted
    ) {
      throw createOAuthError(
        'Saved Home Assistant authorization is invalid',
        'OAUTH_STORE_INVALID'
      );
    }
    try {
      const refreshToken = this.safeStorage.decryptString(
        Buffer.from(stored.refreshTokenEncrypted, 'base64')
      );
      if (!refreshToken) throw new Error('empty refresh token');
      return {
        baseUrl,
        clientId: stored.clientId,
        redirectUri: stored.redirectUri,
        refreshToken,
      };
    } catch {
      throw createOAuthError(
        'Saved Home Assistant authorization could not be decrypted',
        'OAUTH_STORE_DECRYPT'
      );
    }
  }

  writeCredentials(credentials) {
    if (this.credentialsPlace() === 'unprotected') {
      try {
        this.unprotectedSignIn.write({ kind: 'oauth', ...credentials });
      } catch (error) {
        throw createOAuthError(
          error?.message || 'Could not store Home Assistant authorization',
          'OAUTH_STORE_WRITE'
        );
      }
      return;
    }
    const encrypted = this.safeStorage.encryptString(credentials.refreshToken).toString('base64');
    const payload = JSON.stringify(
      {
        version: OAUTH_CREDENTIALS_VERSION,
        baseUrl: credentials.baseUrl,
        clientId: credentials.clientId,
        redirectUri: credentials.redirectUri,
        refreshTokenEncrypted: encrypted,
      },
      null,
      2
    );
    this.writeCredentialPayload(payload);
    // Sealed now, so no unprotected copy is left behind.
    this.forgetUnprotectedCredentials();
  }

  writeCredentialPayload(payload) {
    fs.mkdirSync(this.userDataPath, { recursive: true });
    const temporaryPath = `${this.credentialsPath}.${nodeCrypto.randomBytes(8).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, payload, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(temporaryPath, this.credentialsPath);
      try {
        fs.chmodSync(this.credentialsPath, 0o600);
      } catch {
        // Windows does not apply POSIX file modes.
      }
    } catch (error) {
      try {
        fs.unlinkSync(temporaryPath);
      } catch {
        // Best-effort cleanup only.
      }
      throw createOAuthError(
        error?.message || 'Could not store Home Assistant authorization',
        'OAUTH_STORE_WRITE'
      );
    }
  }

  // What is kept now, as a function that puts it back: a failed replacement must not destroy the
  // sign-in it was replacing.
  snapshotCredentials() {
    if (this.credentialsPlace() === 'unprotected') {
      // Whatever the file holds, an access token included: the new authorization replaces it.
      const previous = this.unprotectedSignIn.read();
      return () => {
        if (previous) this.unprotectedSignIn.write(previous);
        else this.unprotectedSignIn.clear();
      };
    }
    // Preserve the encrypted bytes, even if the old authorization cannot be
    // decrypted. A failed replacement must not destroy the user's recovery copy.
    let previousPayload = null;
    try {
      previousPayload = fs.readFileSync(this.credentialsPath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    return () => {
      if (previousPayload !== null) this.writeCredentialPayload(previousPayload);
      else this.clearCredentials();
    };
  }

  async commitPairingSession(credentials, tokens, persistSession = (session) => session) {
    const restoreCredentials = this.snapshotCredentials();
    const previousSession = this.session;
    this.writeCredentials(credentials);
    const session = this.createSession(credentials, tokens);
    const committedSession = this.session;
    try {
      return await persistSession(session);
    } catch (error) {
      // Main-process commits share the configuration queue. Also avoid undoing
      // a newer authorization if a different caller commits while this awaits.
      if (this.session === committedSession) {
        try {
          restoreCredentials();
        } finally {
          this.session = previousSession;
        }
      }
      throw error;
    }
  }

  clearCredentials() {
    this.session = null;
    try {
      fs.unlinkSync(this.credentialsPath);
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        throw createOAuthError(
          error?.message || 'Could not clear Home Assistant authorization',
          'OAUTH_STORE_CLEAR'
        );
      }
    }
    this.forgetUnprotectedCredentials();
  }

  createSession(credentials, tokens) {
    this.session = {
      baseUrl: credentials.baseUrl,
      clientId: credentials.clientId,
      redirectUri: credentials.redirectUri,
      refreshToken: credentials.refreshToken,
      accessToken: tokens.accessToken,
      expiresAt: this.now() + tokens.expiresIn * 1000,
      // Stable for the life of one authorization while the access token rotates, so the app
      // can tell a routine token refresh from a new sign-in. One-way, so it reveals nothing.
      authorizationId: nodeCrypto
        .createHash('sha256')
        .update(`${credentials.clientId}\u0000${credentials.refreshToken}`)
        .digest('hex')
        .slice(0, 16),
    };
    return this.publicSession();
  }

  publicSession() {
    if (!this.session) return null;
    return {
      baseUrl: this.session.baseUrl,
      accessToken: this.session.accessToken,
      expiresAt: this.session.expiresAt,
      authorizationId: this.session.authorizationId,
    };
  }

  // The main process supplies a commit callback so credentials and configuration
  // enter its mutation queue together. Until that callback creates the session,
  // Cancel and a replacement pairing can still discard the pending authorization.
  async pair(baseUrl, { commit = (createSession) => createSession() } = {}) {
    const normalizedBaseUrl = normalizeHomeAssistantBaseUrl(baseUrl);
    if (this.pairingPromise) {
      // A second request for the same server joins the pairing already waiting in the browser.
      // One for another server must not: it would silently wait on the old server's approval.
      // A canceled pairing is only waiting to settle as canceled; a new request starts afresh.
      if (this.pairingBaseUrl === normalizedBaseUrl && !this.pairingController?.signal.aborted) {
        // A window that asks again (after a reload, say) is told where the sign-in has got to.
        const controller = this.pairingController;
        const latest = this.pairingProgress;
        if (controller && latest) {
          queueMicrotask(() => this.reportPairingProgress(controller, latest));
        }
        return this.pairingPromise;
      }
      this.cancelPairing();
    }
    // Fails before the browser opens when the authorization could not be kept afterwards.
    this.credentialsPlace();
    const controller = new AbortController();
    this.pairingController = controller;
    this.pairingBaseUrl = normalizedBaseUrl;
    const pairing = (async () => {
      // Sign-in goes to the address the check ended at, after any redirects.
      let signInBaseUrl = baseUrl;
      if (normalizedBaseUrl && this.checkAddress) {
        this.reportPairingProgress(controller, { stage: 'checking-address' });
        const checked = await this.checkAddress(normalizedBaseUrl, controller.signal);
        signInBaseUrl = normalizeHomeAssistantBaseUrl(checked?.baseUrl) || baseUrl;
      }
      return authorizeWithLoopback({
        baseUrl: signInBaseUrl,
        signal: controller.signal,
        openExternal: this.openExternal,
        translate: this.translate,
        getLocale: this.getLocale,
        log: this.log,
        onBrowserOpened: (authorizationUrl, { browserFailed = false } = {}) => {
          if (this.pairingController !== controller) return;
          this.pairingAuthorizationUrl = authorizationUrl;
          this.reportPairingProgress(controller, {
            stage: 'waiting-for-approval',
            authorizationUrl,
            browserFailed,
          });
        },
        exchangeCode: async ({ baseUrl: resolvedBaseUrl, clientId, redirectUri, code }) => {
          // The browser has come back: there is nothing left to open again.
          if (this.pairingController === controller) this.pairingAuthorizationUrl = null;
          this.reportPairingProgress(controller, { stage: 'finishing' });
          const response = await this.postForm(`${resolvedBaseUrl}/auth/token`, {
            grant_type: 'authorization_code',
            code,
            client_id: clientId,
          });
          const tokens = parseTokenResponse(response, { requireRefreshToken: true });
          const credentials = {
            baseUrl: resolvedBaseUrl,
            clientId,
            redirectUri,
            refreshToken: tokens.refreshToken,
          };
          const assertActive = () => {
            if (controller.signal.aborted || this.pairingController !== controller) {
              throw createOAuthError(
                'Home Assistant authorization was canceled',
                'OAUTH_AUTHORIZATION_CANCELED'
              );
            }
          };
          assertActive();
          return commit((persistSession) => {
            assertActive();
            // The durable commit has begun. Cancel can no longer report success
            // while configuration persistence is finishing this authorization.
            this.pairingController = null;
            return this.commitPairingSession(credentials, tokens, persistSession);
          });
        },
      });
    })();
    this.pairingPromise = pairing;
    try {
      return await pairing;
    } finally {
      // A superseded pairing settles after its replacement started; leave the new one alone.
      if (this.pairingPromise === pairing) {
        this.pairingPromise = null;
        this.pairingBaseUrl = null;
        this.pairingAuthorizationUrl = null;
        this.pairingProgress = null;
      }
      if (this.pairingController === controller) this.pairingController = null;
    }
  }

  // Progress of the pairing this controller runs; a superseded or canceled one says nothing more.
  reportPairingProgress(controller, progress) {
    if (this.pairingController !== controller || controller.signal.aborted) return;
    this.pairingProgress = progress;
    try {
      this.onPairingProgress(progress);
    } catch (error) {
      this.log.warn?.('Could not report Home Assistant sign-in progress:', error?.message);
    }
  }

  /**
   * Opens the waiting pairing's sign-in address in the browser again, for when it did not open or
   * was closed. Only the address this pairing opened, never one the caller passes.
   * @returns {Promise<boolean>} Whether there was one to open.
   */
  async reopenPairingBrowser() {
    const authorizationUrl = this.pairingAuthorizationUrl;
    if (!authorizationUrl || !this.pairingController || this.pairingController.signal.aborted) {
      return false;
    }
    await this.openExternal(authorizationUrl);
    return true;
  }

  cancelPairing() {
    const controller = this.pairingController;
    if (!controller || controller.signal.aborted) return false;
    controller.abort();
    return true;
  }

  // A pairing that finished while a refresh was in flight has replaced the saved authorization;
  // the old refresh token being rejected says nothing about the new one.
  isStoredRefreshToken(credentials) {
    try {
      return this.readCredentials()?.refreshToken === credentials.refreshToken;
    } catch {
      return false;
    }
  }

  async restore() {
    const credentials = this.readCredentials();
    if (!credentials) return null;
    return this.refresh(credentials);
  }

  // The authorization to renew. When it can no longer be read because nowhere may keep it (the
  // choice to keep it without a keyring was turned off, which deleted it), the one this session
  // signed in with serves until the widget closes, as an unsaved access token does.
  credentialsToRefresh() {
    try {
      return this.readCredentials();
    } catch (error) {
      if (error?.code !== 'OAUTH_SECURE_STORAGE_UNAVAILABLE' || !this.session) throw error;
      const { baseUrl, clientId, redirectUri, refreshToken } = this.session;
      return { baseUrl, clientId, redirectUri, refreshToken };
    }
  }

  /**
   * Saves the authorization this session is signed in with to the Unprotected sign-in, when that
   * is where it belongs and it is not there: the choice to keep it without a keyring was turned
   * off, which deleted it, and has been turned on again before the widget closed.
   *
   * @returns {boolean} Whether it was written.
   */
  keepSessionCredentials() {
    if (!this.session) return false;
    if (this.credentialsPlace() !== 'unprotected') return false;
    if (this.unprotectedSignIn.read()?.kind === 'oauth') return false;
    const { baseUrl, clientId, redirectUri, refreshToken } = this.session;
    this.writeCredentials({ baseUrl, clientId, redirectUri, refreshToken });
    return true;
  }

  /**
   * @param {ReturnType<HomeAssistantOAuthClient['credentialsToRefresh']>} [credentials]
   * @param {{fallbackUrls?: string[]}} [options]
   */
  async refresh(credentials = null, { fallbackUrls = [] } = {}) {
    if (this.refreshPromise) return this.refreshPromise;
    const resolvedCredentials = credentials || this.credentialsToRefresh();
    if (!resolvedCredentials) return null;
    const candidateUrls = [
      resolvedCredentials.baseUrl,
      ...(Array.isArray(fallbackUrls) ? fallbackUrls : [])
        .map((url) => normalizeHomeAssistantBaseUrl(url))
        .filter((url) => url && url !== resolvedCredentials.baseUrl),
    ];
    this.refreshPromise = (async () => {
      let lastError = null;
      for (let index = 0; index < candidateUrls.length; index += 1) {
        const targetBaseUrl = candidateUrls[index];
        try {
          const response = await this.postForm(`${targetBaseUrl}/auth/token`, {
            grant_type: 'refresh_token',
            refresh_token: resolvedCredentials.refreshToken,
            client_id: resolvedCredentials.clientId,
          });
          const tokens = parseTokenResponse(response);
          const session = this.createSession(resolvedCredentials, tokens);
          return targetBaseUrl !== resolvedCredentials.baseUrl
            ? { ...session, activeBaseUrl: targetBaseUrl }
            : session;
        } catch (error) {
          lastError = error;
          if (
            error?.code === 'OAUTH_INVALID_GRANT' &&
            this.isStoredRefreshToken(resolvedCredentials)
          ) {
            this.clearCredentials();
            throw error;
          }
          const isNetworkFailure =
            error?.code === 'OAUTH_TOKEN_NETWORK' || error?.code === 'OAUTH_TOKEN_TIMEOUT';
          if (!isNetworkFailure || index === candidateUrls.length - 1) {
            throw error;
          }
        }
      }
      throw lastError;
    })();
    try {
      return await this.refreshPromise;
    } finally {
      this.refreshPromise = null;
    }
  }

  async revoke() {
    let credentials;
    try {
      // The running session's own when nothing is saved any more (the choice to keep it without a
      // keyring was turned off): an authorization that sat in a plain file is the one to revoke.
      credentials = this.credentialsToRefresh();
    } catch (error) {
      this.log.warn?.('Saved Home Assistant OAuth credentials could not be read for revocation');
      this.clearCredentials();
      return { success: true, revokedRemotely: false, warning: error?.message || String(error) };
    }
    let revokedRemotely = false;
    let warning = '';
    if (credentials) {
      try {
        const response = await this.postForm(`${credentials.baseUrl}/auth/revoke`, {
          token: credentials.refreshToken,
        });
        revokedRemotely = Number(response?.status || 0) === 200;
        if (!revokedRemotely) warning = 'Home Assistant did not confirm token revocation';
      } catch (error) {
        warning = error?.message || 'Home Assistant could not be reached for token revocation';
      }
    }
    this.clearCredentials();
    return { success: true, revokedRemotely, ...(warning ? { warning } : {}) };
  }
}

module.exports = {
  OAUTH_CALLBACK_PATH,
  OAUTH_CREDENTIALS_FILE,
  HomeAssistantOAuthClient,
  authorizeWithLoopback,
  buildAuthorizationUrl,
  isLoopbackOAuthClient,
  normalizeHomeAssistantBaseUrl,
  parseTokenResponse,
  checkHomeAssistantAddress,
  requestFormWithElectronNet,
  sendCallbackPage,
  statesMatch,
};
