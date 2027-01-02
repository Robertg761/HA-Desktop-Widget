/* global process, Buffer, setTimeout, clearTimeout, URL, URLSearchParams, AbortController, AbortSignal */

const fs = require('fs');
const http = require('http');
const path = require('path');
const nodeCrypto = require('crypto');
const { OAUTH_CALLBACK_PATH, sendCallbackPage, statesMatch } = require('./ha-oauth.cjs');

// The hosted sync service this build talks to. Empty keeps the Cloud option
// hidden; set it (or HA_WIDGET_CLOUD_SYNC_URL) once the service is deployed.
const DEFAULT_CLOUD_SYNC_SERVICE_URL = 'https://sync.hadesktopwidget.com';
const CLOUD_SYNC_CREDENTIALS_VERSION = 1;
const CLOUD_SYNC_CREDENTIALS_FILE = 'cloud-sync-account.json';
// Which account was signed in last, kept after signing out (never the token), so
// signing back in to it can carry on from the sync history it left.
const CLOUD_SYNC_LAST_ACCOUNT_FILE = 'cloud-sync-last-account.json';
const CLOUD_SYNC_SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
const CLOUD_SYNC_REQUEST_TIMEOUT_MS = 20 * 1000;
// A little over the service's 512 KB profile limit, for headers and errors.
const CLOUD_SYNC_MAX_RESPONSE_BYTES = 600 * 1024;
const CLOUD_SYNC_PROVIDERS = new Set(['google', 'github']);

function createCloudSyncError(message, code, status = 0) {
  /** @type {Error & {code?: string, status?: number}} */
  const error = new Error(message);
  error.code = code;
  if (status) error.status = status;
  return error;
}

/**
 * Accepts an https service address, or plain http on this machine for local
 * development, and reduces it to its origin.
 */
function normalizeCloudSyncServiceUrl(value) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) return '';
    if (url.username || url.password) return '';
    return url.origin;
  } catch {
    return '';
  }
}

function resolveCloudSyncServiceUrl(env = process.env) {
  return normalizeCloudSyncServiceUrl(
    env.HA_WIDGET_CLOUD_SYNC_URL || DEFAULT_CLOUD_SYNC_SERVICE_URL
  );
}

/**
 * Whether a subscription page the service hands back is one of Stripe's own
 * (Checkout or the billing portal), the only pages billing may open.
 */
function isStripeBillingUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (host === 'checkout.stripe.com' ||
        host === 'billing.stripe.com' ||
        host.endsWith('.stripe.com'))
    );
  } catch {
    return false;
  }
}

/** The service's id for an account, which unlike the email is always present and unique. */
function normalizeAccountId(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const id = String(value).trim();
  return id.length <= 128 ? id : '';
}

function parseEtagRevision(value) {
  const match = /^(?:W\/)?"(\d{1,15})"$/.exec(String(value || '').trim());
  return match ? Number(match[1]) : null;
}

/**
 * Waits for the browser to return to a one-shot loopback address, as the
 * service's sign-in hands its one-time code to the app there.
 */
function listenForLoopbackCallback({
  signal,
  timeoutMs,
  createServer,
  translate: t,
  expectedState,
}) {
  let settle;
  let fail;
  let settled = false;
  const result = new Promise((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  result.catch(() => {});
  const finish = (callback, value) => {
    if (settled) return;
    settled = true;
    callback(value);
  };
  const onAbort = () =>
    finish(fail, createCloudSyncError('Sign-in was canceled', 'CLOUD_SYNC_SIGN_IN_CANCELED'));
  signal?.addEventListener('abort', onAbort, { once: true });

  const server = createServer((request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    if (request.method !== 'GET' || url.pathname !== OAUTH_CALLBACK_PATH) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    if (settled) {
      sendCallbackPage(response, 409, t('Sign-in already handled'), t('Return to the app.'));
      return;
    }
    // Anything on this machine can call the loopback address, so a request without
    // this sign-in's state is turned away without ending the sign-in it did not start.
    if (!statesMatch(expectedState, url.searchParams.get('state') || '')) {
      sendCallbackPage(
        response,
        400,
        t('Sign-in rejected'),
        t('The sign-in did not match this app. Return to the app and try again.')
      );
      return;
    }
    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code') || '';
    if (error || !code || code.length > 256) {
      sendCallbackPage(
        response,
        400,
        t('Sign-in not completed'),
        t('Return to the app to try again.')
      );
      finish(
        fail,
        createCloudSyncError(
          error === 'access_denied' ? 'Sign-in was declined' : 'Sign-in did not complete',
          error === 'access_denied' ? 'CLOUD_SYNC_SIGN_IN_DECLINED' : 'CLOUD_SYNC_SIGN_IN_FAILED'
        )
      );
      return;
    }
    sendCallbackPage(
      response,
      200,
      t('Signed in to Cloud Sync'),
      t('You can close this browser tab and return to the desktop app.')
    );
    finish(settle, code);
  });

  const listening = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(undefined);
    });
  });
  const timeoutId = setTimeout(
    () => finish(fail, createCloudSyncError('Sign-in timed out', 'CLOUD_SYNC_SIGN_IN_TIMEOUT')),
    timeoutMs
  );
  timeoutId.unref?.();

  return {
    listening,
    result,
    redirectUri: () => `http://127.0.0.1:${server.address().port}${OAUTH_CALLBACK_PATH}`,
    close: async () => {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onAbort);
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve(undefined)));
    },
  };
}

/**
 * The desktop side of Cloud Sync: signing in through the browser, keeping the
 * session token in secure storage, and reading and writing the synced profile.
 */
class CloudSyncClient {
  constructor({
    serviceUrl,
    safeStorage,
    platform,
    userDataPath,
    openExternal,
    fetchImpl,
    isSecureStorageAvailable,
    deviceName = '',
    translate = (text) => text,
    createServer = http.createServer,
    randomBytes = nodeCrypto.randomBytes,
    signInTimeoutMs = CLOUD_SYNC_SIGN_IN_TIMEOUT_MS,
    requestTimeoutMs = CLOUD_SYNC_REQUEST_TIMEOUT_MS,
  }) {
    this.serviceUrl = normalizeCloudSyncServiceUrl(serviceUrl);
    this.safeStorage = safeStorage;
    this.platform = platform;
    this.userDataPath = userDataPath;
    this.openExternal = openExternal;
    this.fetchImpl = fetchImpl;
    this.isSecureStorageAvailable = isSecureStorageAvailable;
    this.deviceName = String(deviceName || '').slice(0, 64);
    this.translate = translate;
    this.createServer = createServer;
    this.randomBytes = randomBytes;
    this.signInTimeoutMs = signInTimeoutMs;
    this.requestTimeoutMs = requestTimeoutMs;
    this.credentialsPath = path.join(userDataPath, CLOUD_SYNC_CREDENTIALS_FILE);
    this.lastAccountPath = path.join(userDataPath, CLOUD_SYNC_LAST_ACCOUNT_FILE);
    this.signInController = null;
  }

  isAvailable() {
    return !!this.serviceUrl;
  }

  assertAvailable() {
    if (!this.isAvailable()) {
      throw createCloudSyncError(
        'Cloud Sync is not available in this build',
        'CLOUD_SYNC_UNAVAILABLE'
      );
    }
  }

  assertSecureStorage() {
    if (!this.isSecureStorageAvailable(this.safeStorage, this.platform)) {
      throw createCloudSyncError(
        'Secure credential storage is unavailable on this system',
        'CLOUD_SYNC_SECURE_STORAGE_UNAVAILABLE'
      );
    }
  }

  readStoredCredentials() {
    let stored;
    try {
      stored = JSON.parse(fs.readFileSync(this.credentialsPath, 'utf8'));
    } catch {
      return null;
    }
    if (
      stored?.version !== CLOUD_SYNC_CREDENTIALS_VERSION ||
      stored.serviceUrl !== this.serviceUrl ||
      typeof stored.tokenEncrypted !== 'string' ||
      !stored.tokenEncrypted
    ) {
      return null;
    }
    return stored;
  }

  /**
   * The signed-in account as last seen, without a network request. A sign-in saved
   * before account ids were kept has an empty `id`.
   */
  getStoredAccount() {
    if (!this.isAvailable()) return null;
    const stored = this.readStoredCredentials();
    return stored
      ? {
          id: normalizeAccountId(stored.userId),
          email: stored.email || '',
          provider: stored.provider || '',
        }
      : null;
  }

  readToken() {
    return this.readSession().token;
  }

  /** The session token, and the sealed form it is saved in, which names this sign-in. */
  readSession() {
    this.assertAvailable();
    const stored = this.readStoredCredentials();
    if (!stored) {
      throw createCloudSyncError('Sign in to Cloud Sync to keep syncing', 'CLOUD_SYNC_SIGNED_OUT');
    }
    this.assertSecureStorage();
    try {
      const token = this.safeStorage.decryptString(Buffer.from(stored.tokenEncrypted, 'base64'));
      if (!token) throw new Error('empty token');
      return { token, tokenEncrypted: stored.tokenEncrypted };
    } catch {
      throw createCloudSyncError(
        'The saved Cloud Sync sign-in could not be read. Sign in again.',
        'CLOUD_SYNC_SIGNED_OUT'
      );
    }
  }

  writeCredentials({ token, id, email, provider }) {
    this.assertSecureStorage();
    this.writeFileAtomically(this.credentialsPath, {
      version: CLOUD_SYNC_CREDENTIALS_VERSION,
      serviceUrl: this.serviceUrl,
      userId: id || '',
      email: email || '',
      provider,
      tokenEncrypted: this.safeStorage.encryptString(token).toString('base64'),
    });
  }

  writeFileAtomically(filePath, value) {
    const payload = JSON.stringify(value, null, 2);
    fs.mkdirSync(this.userDataPath, { recursive: true });
    const temporaryPath = `${filePath}.${this.randomBytes(8).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, payload, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(temporaryPath, filePath);
    } catch (error) {
      try {
        fs.unlinkSync(temporaryPath);
      } catch {
        // Best-effort cleanup only.
      }
      throw error;
    }
  }

  /**
   * Forgets the saved sign-in. The account it belonged to is remembered (by id, or
   * by email for a sign-in saved before ids were kept) unless `forgetAccount`, as
   * deleting the account does.
   */
  clearCredentials({ forgetAccount = false } = {}) {
    const account = forgetAccount ? null : this.getStoredAccount();
    if (account && (account.id || account.email)) {
      try {
        this.writeFileAtomically(this.lastAccountPath, {
          version: CLOUD_SYNC_CREDENTIALS_VERSION,
          serviceUrl: this.serviceUrl,
          userId: account.id,
          email: account.id ? '' : account.email,
          provider: account.provider,
        });
      } catch {
        // Only costs a fresh comparison on the next sign-in.
      }
    }
    for (const filePath of forgetAccount
      ? [this.credentialsPath, this.lastAccountPath]
      : [this.credentialsPath]) {
      try {
        fs.unlinkSync(filePath);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
  }

  /** The account signed in before the last sign-out or expired session, if any. */
  getLastAccount() {
    if (!this.isAvailable()) return null;
    let stored;
    try {
      stored = JSON.parse(fs.readFileSync(this.lastAccountPath, 'utf8'));
    } catch {
      return null;
    }
    if (
      stored?.version !== CLOUD_SYNC_CREDENTIALS_VERSION ||
      stored.serviceUrl !== this.serviceUrl
    ) {
      return null;
    }
    const account = {
      id: normalizeAccountId(stored.userId),
      email: typeof stored.email === 'string' ? stored.email : '',
      provider: typeof stored.provider === 'string' ? stored.provider : '',
    };
    return account.id || account.email ? account : null;
  }

  /**
   * @param {string} pathname
   * @param {{method?: string, token?: string | null, body?: unknown, headers?: Record<string, string>}} [options]
   */
  async request(pathname, { method = 'GET', token = null, body, headers = {} } = {}) {
    this.assertAvailable();
    /** @type {RequestInit & {headers: Record<string, string>}} */
    const init = {
      method,
      headers: { Accept: 'application/json', ...headers },
      signal: AbortSignal.timeout(this.requestTimeoutMs),
      redirect: 'error',
    };
    if (token) init.headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) {
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
      init.headers['Content-Type'] = 'application/json';
    }
    let response;
    try {
      response = await this.fetchImpl(`${this.serviceUrl}${pathname}`, init);
    } catch (error) {
      throw createCloudSyncError(
        'Cloud Sync could not be reached. Check your connection.',
        error?.name === 'TimeoutError' ? 'CLOUD_SYNC_TIMEOUT' : 'CLOUD_SYNC_NETWORK'
      );
    }
    const text = await response.text();
    if (Buffer.byteLength(text, 'utf8') > CLOUD_SYNC_MAX_RESPONSE_BYTES) {
      throw createCloudSyncError(
        'Cloud Sync sent an unexpectedly large reply',
        'CLOUD_SYNC_RESPONSE'
      );
    }
    return { status: response.status, headers: response.headers, text };
  }

  /**
   * An authenticated request. An expired or revoked session clears the saved
   * sign-in, so the app shows the signed-out state instead of retrying forever.
   * A sign-in made while the request was under way is kept: only the session
   * the service refused is forgotten.
   */
  async authedRequest(pathname, options = {}) {
    const session = this.readSession();
    const response = await this.request(pathname, { ...options, token: session.token });
    if (response.status === 401) {
      if (this.readStoredCredentials()?.tokenEncrypted === session.tokenEncrypted) {
        this.clearCredentials();
      }
      throw createCloudSyncError(
        'Sign in to Cloud Sync again to keep syncing',
        'CLOUD_SYNC_SIGNED_OUT',
        401
      );
    }
    return response;
  }

  static parseJson(response) {
    try {
      return JSON.parse(response.text || '{}');
    } catch {
      return {};
    }
  }

  static failure(response, fallback) {
    const body = CloudSyncClient.parseJson(response);
    return createCloudSyncError(
      typeof body.message === 'string' && body.message ? body.message : fallback,
      typeof body.error === 'string'
        ? `CLOUD_SYNC_${body.error.toUpperCase()}`
        : 'CLOUD_SYNC_ERROR',
      response.status
    );
  }

  async getServiceConfig() {
    const response = await this.request('/v1/config');
    if (response.status !== 200)
      throw CloudSyncClient.failure(response, 'Cloud Sync is unavailable');
    const body = CloudSyncClient.parseJson(response);
    return {
      providers: (Array.isArray(body.providers) ? body.providers : []).filter((provider) =>
        CLOUD_SYNC_PROVIDERS.has(provider)
      ),
      billingAvailable: body.billingAvailable === true,
    };
  }

  /**
   * Signs in through the browser: the service redirects back to a one-shot
   * loopback address with a one-time code, which is redeemed with this
   * sign-in's PKCE verifier for a session token.
   */
  async signIn(provider) {
    this.assertAvailable();
    if (!CLOUD_SYNC_PROVIDERS.has(provider)) {
      throw createCloudSyncError('Unsupported sign-in method', 'CLOUD_SYNC_PROVIDER');
    }
    this.assertSecureStorage();
    this.cancelSignIn();
    const controller = new AbortController();
    this.signInController = controller;
    const verifier = this.randomBytes(32).toString('base64url');
    const challenge = nodeCrypto.createHash('sha256').update(verifier).digest('base64url');
    const state = this.randomBytes(32).toString('base64url');
    const callback = listenForLoopbackCallback({
      signal: controller.signal,
      timeoutMs: this.signInTimeoutMs,
      createServer: this.createServer,
      translate: this.translate,
      expectedState: state,
    });
    try {
      await callback.listening;
      const redirectUri = callback.redirectUri();
      const startUrl = new URL(`${this.serviceUrl}/v1/auth/start`);
      startUrl.search = new URLSearchParams({
        provider,
        redirect_uri: redirectUri,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      }).toString();
      await this.openExternal(startUrl.toString());
      const code = await callback.result;
      const response = await this.request('/v1/auth/token', {
        method: 'POST',
        body: {
          code,
          code_verifier: verifier,
          redirect_uri: redirectUri,
          device_name: this.deviceName,
        },
      });
      const body = CloudSyncClient.parseJson(response);
      const issued = response.status === 200 && typeof body.token === 'string' && body.token;
      // Signed out or canceled while the code was being redeemed: the session it
      // opened is ended rather than saved, so it cannot sign this device back in.
      if (controller.signal.aborted) {
        if (issued) {
          await this.request('/v1/auth/signout', { method: 'POST', token: body.token }).catch(
            () => {}
          );
        }
        throw createCloudSyncError('Sign-in was canceled', 'CLOUD_SYNC_SIGN_IN_CANCELED');
      }
      if (!issued) {
        throw CloudSyncClient.failure(response, 'Sign-in could not be completed');
      }
      const id = normalizeAccountId(body.user?.id);
      const email = typeof body.user?.email === 'string' ? body.user.email : '';
      this.writeCredentials({ token: body.token, id, email, provider });
      return { id, email, provider };
    } finally {
      if (this.signInController === controller) this.signInController = null;
      await callback.close();
    }
  }

  cancelSignIn() {
    this.signInController?.abort();
    this.signInController = null;
  }

  /**
   * Ends the session on the service when it can, and always forgets it here. A
   * sign-in still waiting for the browser is canceled first, so it cannot finish
   * afterwards and sign this device back in.
   */
  async signOut() {
    this.cancelSignIn();
    try {
      const stored = this.readStoredCredentials();
      if (stored)
        await this.request('/v1/auth/signout', { method: 'POST', token: this.readToken() });
    } catch {
      // Signing out locally must work offline too.
    } finally {
      this.clearCredentials();
    }
  }

  async getAccount() {
    const response = await this.authedRequest('/v1/account');
    if (response.status !== 200)
      throw CloudSyncClient.failure(response, 'Account details are unavailable');
    const body = CloudSyncClient.parseJson(response);
    const entitlement = body.entitlement || {};
    return {
      id: normalizeAccountId(body.user?.id),
      email: typeof body.user?.email === 'string' ? body.user.email : '',
      providers: Array.isArray(body.providers) ? body.providers : [],
      billingAvailable: body.billingAvailable === true,
      entitled: entitlement.entitled === true,
      entitlementReason: typeof entitlement.reason === 'string' ? entitlement.reason : 'none',
      subscriptionStatus: entitlement.subscriptionStatus || null,
      currentPeriodEnd: Number(entitlement.currentPeriodEnd) || null,
      trialEndsAt: Number(entitlement.trialEndsAt) || null,
      hasBillingAccount: entitlement.hasBillingAccount === true,
    };
  }

  /** @returns {Promise<{exists: boolean, text: string|null, revision: number|null}>} */
  async readProfile() {
    const response = await this.authedRequest('/v1/profile');
    if (response.status === 404) return { exists: false, text: null, revision: null };
    if (response.status !== 200)
      throw CloudSyncClient.failure(response, 'Synced settings could not be read');
    const revision = parseEtagRevision(response.headers.get('ETag'));
    if (revision === null) {
      throw createCloudSyncError(
        'Cloud Sync sent a reply without a revision',
        'CLOUD_SYNC_RESPONSE'
      );
    }
    return { exists: true, text: response.text, revision };
  }

  /**
   * Writes the profile only if it is still at `expectedRevision` (null: only if
   * none exists yet). A lost race is reported, never resolved by overwriting.
   */
  async writeProfile(serialized, expectedRevision) {
    const headers =
      expectedRevision === null
        ? { 'If-None-Match': '*' }
        : { 'If-Match': `"${expectedRevision}"` };
    const response = await this.authedRequest('/v1/profile', {
      method: 'PUT',
      body: serialized,
      headers,
    });
    if (response.status === 412) {
      throw createCloudSyncError(
        'The synced settings changed on another device',
        'CLOUD_SYNC_CONFLICT',
        412
      );
    }
    if (response.status !== 200)
      throw CloudSyncClient.failure(response, 'Synced settings could not be saved');
    return { revision: parseEtagRevision(response.headers.get('ETag')) };
  }

  /** Opens checkout for a new subscriber, or the billing portal for an existing one. */
  async openBilling() {
    const account = await this.getAccount();
    const manageExisting =
      account.hasBillingAccount &&
      account.subscriptionStatus !== 'canceled' &&
      account.subscriptionStatus !== 'incomplete_expired';
    const pathname = manageExisting ? '/v1/billing/portal' : '/v1/billing/checkout';
    const response = await this.authedRequest(pathname, { method: 'POST' });
    const body = CloudSyncClient.parseJson(response);
    if (response.status !== 200 || typeof body.url !== 'string' || !isStripeBillingUrl(body.url)) {
      throw CloudSyncClient.failure(response, 'The subscription page could not be opened');
    }
    await this.openExternal(body.url);
    return { opened: manageExisting ? 'portal' : 'checkout' };
  }

  /**
   * The account's signed-in devices, this one marked `current`, most recently used first.
   * @returns {Promise<Array<{id: string, name: string, signedInAt: number|null,
   *   lastUsedAt: number|null, current: boolean}>>}
   */
  async listDevices() {
    const response = await this.authedRequest('/v1/devices');
    if (response.status !== 200)
      throw CloudSyncClient.failure(response, 'Signed-in devices are unavailable');
    const body = CloudSyncClient.parseJson(response);
    return (Array.isArray(body.devices) ? body.devices : [])
      .filter((device) => device && typeof device.id === 'string' && device.id)
      .map((device) => ({
        id: device.id,
        name: typeof device.name === 'string' ? device.name.slice(0, 64) : '',
        signedInAt: Number(device.signedInAt) || null,
        lastUsedAt: Number(device.lastUsedAt) || null,
        current: device.current === true,
      }));
  }

  /**
   * Signs out one other device. A device already signed out counts as done. This device
   * signs out with signOut(), which also forgets the sign-in here.
   */
  async signOutDevice(deviceId) {
    const id = String(deviceId || '');
    if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) {
      throw createCloudSyncError('That device could not be signed out', 'CLOUD_SYNC_REQUEST');
    }
    const response = await this.authedRequest(`/v1/devices/${id}`, { method: 'DELETE' });
    if (response.status === 404) return { signedOut: false };
    if (response.status !== 200)
      throw CloudSyncClient.failure(response, 'That device could not be signed out');
    if (CloudSyncClient.parseJson(response).current === true) this.clearCredentials();
    return { signedOut: true };
  }

  /** Signs out every device on the account except this one. */
  async signOutOtherDevices() {
    const response = await this.authedRequest('/v1/devices/sign-out-others', { method: 'POST' });
    if (response.status !== 200)
      throw CloudSyncClient.failure(response, 'The other devices could not be signed out');
    const body = CloudSyncClient.parseJson(response);
    return { signedOut: Number(body.signedOut) || 0 };
  }

  async deleteAccount() {
    const response = await this.authedRequest('/v1/account', { method: 'DELETE' });
    if (response.status !== 200)
      throw CloudSyncClient.failure(response, 'The account could not be deleted');
    this.clearCredentials({ forgetAccount: true });
  }
}

module.exports = {
  CLOUD_SYNC_CREDENTIALS_FILE,
  CLOUD_SYNC_LAST_ACCOUNT_FILE,
  CloudSyncClient,
  isStripeBillingUrl,
  normalizeCloudSyncServiceUrl,
  parseEtagRevision,
  resolveCloudSyncServiceUrl,
};
