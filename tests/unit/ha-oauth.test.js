/**
 * @jest-environment node
 */

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const {
  OAUTH_CREDENTIALS_FILE,
  HomeAssistantOAuthClient,
  authorizeWithLoopback,
  buildAuthorizationUrl,
  isLoopbackOAuthClient,
  normalizeHomeAssistantBaseUrl,
  parseTokenResponse,
  checkHomeAssistantAddress,
} = require('../../src/ha-oauth.cjs');
const {
  UNPROTECTED_SIGN_IN_FILE,
  createUnprotectedSignIn,
} = require('../../src/unprotected-sign-in.cjs');

const flushPromises = async () => {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
};

function createTemporaryDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-oauth-'));
}

function createSafeStorage() {
  return {
    encryptString: jest.fn((value) => Buffer.from(`encrypted:${value}`, 'utf8')),
    decryptString: jest.fn((value) => value.toString('utf8').replace(/^encrypted:/, '')),
  };
}

function requestCallback(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      })
      .on('error', reject);
  });
}

function requestCallbackPage(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (response) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          body += chunk;
        });
        response.on('end', () => resolve({ statusCode: response.statusCode, body }));
      })
      .on('error', reject);
  });
}

describe('Home Assistant OAuth', () => {
  const temporaryDirectories = [];

  afterEach(() => {
    for (const directory of temporaryDirectories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('normalizes Home Assistant URLs, dropping credentials and refusing foreign schemes', () => {
    expect(normalizeHomeAssistantBaseUrl(' homeassistant.local:8123/path ')).toBe(
      'http://homeassistant.local:8123'
    );
    expect(normalizeHomeAssistantBaseUrl('https://ha.example.test/')).toBe(
      'https://ha.example.test'
    );
    expect(normalizeHomeAssistantBaseUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeHomeAssistantBaseUrl('http://user:secret@ha.local')).toBe('http://ha.local');
  });

  test('builds an authorization URL with an exact loopback client and state', () => {
    const clientId = 'http://127.0.0.1:40123/';
    const redirectUri = 'http://127.0.0.1:40123/oauth/callback';
    const authorizationUrl = new URL(
      buildAuthorizationUrl('https://ha.example.test', clientId, redirectUri, 'expected-state')
    );

    expect(isLoopbackOAuthClient(clientId, redirectUri)).toBe(true);
    expect(isLoopbackOAuthClient(clientId, 'http://127.0.0.1:40124/oauth/callback')).toBe(false);
    expect(authorizationUrl.origin).toBe('https://ha.example.test');
    expect(authorizationUrl.pathname).toBe('/auth/authorize');
    expect(authorizationUrl.searchParams.get('client_id')).toBe(clientId);
    expect(authorizationUrl.searchParams.get('redirect_uri')).toBe(redirectUri);
    expect(authorizationUrl.searchParams.get('state')).toBe('expected-state');
  });

  test('accepts a single valid loopback callback and exchanges its code', async () => {
    const exchangeCode = jest.fn(async ({ code, clientId, redirectUri }) => ({
      code,
      clientId,
      redirectUri,
    }));
    let callbackStatus;

    const result = await authorizeWithLoopback({
      baseUrl: 'https://ha.example.test/',
      timeoutMs: 2000,
      openExternal: async (rawAuthorizationUrl) => {
        const authorizationUrl = new URL(rawAuthorizationUrl);
        const callbackUrl = new URL(authorizationUrl.searchParams.get('redirect_uri'));
        callbackUrl.searchParams.set('code', 'one-time-code');
        callbackUrl.searchParams.set('state', authorizationUrl.searchParams.get('state'));
        // The browser's answer comes once the code is exchanged, after authorization returns.
        callbackStatus = requestCallback(callbackUrl);
      },
      exchangeCode,
    });

    await expect(callbackStatus).resolves.toBe(200);
    expect(result.code).toBe('one-time-code');
    expect(result.clientId).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect(result.redirectUri).toBe(`${result.clientId.replace(/\/$/, '')}/oauth/callback`);
    expect(exchangeCode).toHaveBeenCalledTimes(1);
  });

  test('turns away a callback whose state does not match without ending the pairing', async () => {
    const exchangeCode = jest.fn(async ({ code }) => ({ code }));
    let forgedStatus;
    const result = await authorizeWithLoopback({
      baseUrl: 'http://ha.local:8123',
      timeoutMs: 2000,
      openExternal: async (rawAuthorizationUrl) => {
        const authorizationUrl = new URL(rawAuthorizationUrl);
        const forgedUrl = new URL(authorizationUrl.searchParams.get('redirect_uri'));
        forgedUrl.searchParams.set('code', 'stolen-code');
        forgedUrl.searchParams.set('state', 'wrong-state');
        forgedStatus = await requestCallback(forgedUrl);

        // Home Assistant's own redirect still completes the pairing afterwards.
        const callbackUrl = new URL(authorizationUrl.searchParams.get('redirect_uri'));
        callbackUrl.searchParams.set('code', 'one-time-code');
        callbackUrl.searchParams.set('state', authorizationUrl.searchParams.get('state'));
        await requestCallback(callbackUrl);
      },
      exchangeCode,
    });

    expect(forgedStatus).toBe(400);
    expect(result.code).toBe('one-time-code');
    expect(exchangeCode).toHaveBeenCalledTimes(1);
    expect(exchangeCode.mock.calls[0][0].code).toBe('one-time-code');
  });

  test('shows the browser callback pages in the app language, escaped', async () => {
    const catalog = {
      'HA Desktop Widget connected': 'HA Desktop Widget verbunden',
      'You can close this browser tab and return to the desktop app.':
        'Du kannst diesen Tab schließen & zur <App> zurückkehren.',
    };
    let page;

    await authorizeWithLoopback({
      baseUrl: 'https://ha.example.test/',
      timeoutMs: 2000,
      translate: (key) => catalog[key] || key,
      openExternal: async (rawAuthorizationUrl) => {
        const authorizationUrl = new URL(rawAuthorizationUrl);
        const callbackUrl = new URL(authorizationUrl.searchParams.get('redirect_uri'));
        callbackUrl.searchParams.set('code', 'one-time-code');
        callbackUrl.searchParams.set('state', authorizationUrl.searchParams.get('state'));
        page = requestCallbackPage(callbackUrl);
      },
      exchangeCode: jest.fn(async () => ({})),
    });
    page = await page;

    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<title>HA Desktop Widget verbunden</title>');
    expect(page.body).toContain(
      '<p>Du kannst diesen Tab schließen &amp; zur &lt;App&gt; zurückkehren.</p>'
    );
  });

  describe('browser callback page direction', () => {
    async function callbackPageFor(options) {
      let page;
      await authorizeWithLoopback({
        baseUrl: 'https://ha.example.test/',
        timeoutMs: 2000,
        ...options,
        openExternal: async (rawAuthorizationUrl) => {
          const authorizationUrl = new URL(rawAuthorizationUrl);
          const callbackUrl = new URL(authorizationUrl.searchParams.get('redirect_uri'));
          callbackUrl.searchParams.set('code', 'one-time-code');
          callbackUrl.searchParams.set('state', authorizationUrl.searchParams.get('state'));
          page = requestCallbackPage(callbackUrl);
        },
        exchangeCode: jest.fn(async () => ({})),
      });
      return (await page).body;
    }

    test('lays an Arabic page out right to left and in the language it is written in', async () => {
      const body = await callbackPageFor({ getLocale: () => 'ar' });

      expect(body).toContain('<html lang="ar" dir="rtl">');
    });

    test('keeps a left-to-right language left to right, with a regional code intact', async () => {
      expect(await callbackPageFor({ getLocale: () => 'de-AT' })).toContain(
        '<html lang="de-AT" dir="ltr">'
      );
      expect(await callbackPageFor({})).toContain('<html lang="en" dir="ltr">');
    });

    test('follows the browser light or dark scheme, and still allows no script or remote content', async () => {
      const body = await callbackPageFor({ getLocale: () => 'ar' });

      expect(body).toContain('<meta name="color-scheme" content="light dark">');
      expect(body).toContain("default-src 'none'; style-src 'unsafe-inline'");
    });

    test('escapes the locale like the rest of the page', async () => {
      const body = await callbackPageFor({ getLocale: () => '"><script>' });

      expect(body).not.toContain('<script>');
    });
  });

  test('passes the client translator to the pairing callback pages', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    let page;
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal: async (rawAuthorizationUrl) => {
        const authorizationUrl = new URL(rawAuthorizationUrl);
        const callbackUrl = new URL(authorizationUrl.searchParams.get('redirect_uri'));
        callbackUrl.searchParams.set('code', 'stolen-code');
        callbackUrl.searchParams.set('state', 'wrong-state');
        page = await requestCallbackPage(callbackUrl);
        // The forged callback leaves the pairing waiting, so the test ends it.
        client.cancelPairing();
      },
      postForm: jest.fn(),
      isSecureStorageAvailable: () => true,
      translate: (key) => ({ 'Authorization rejected': 'Autorisierung abgelehnt' })[key] || key,
    });

    await expect(client.pair('http://ha.local:8123')).rejects.toMatchObject({
      code: 'OAUTH_AUTHORIZATION_CANCELED',
    });
    expect(page.statusCode).toBe(400);
    expect(page.body).toContain('<h1>Autorisierung abgelehnt</h1>');
  });

  // A loopback listener without sockets, so the pairing's own timers can be faked: the browser's
  // visit is a call of the request handler, and its answer is what the handler writes.
  function createFakeLoopback() {
    const loopback = { handler: null, closed: false, unref: jest.fn() };
    loopback.createServer = (handler) => {
      loopback.handler = handler;
      return {
        once: jest.fn(),
        removeListener: jest.fn(),
        listen: (_port, _host, ready) => ready(),
        address: () => ({ port: 40123 }),
        unref: loopback.unref,
        closeAllConnections: jest.fn(),
        close: (done) => {
          loopback.closed = true;
          done?.();
        },
      };
    };
    // What the browser gets for a visit with these query fields (state defaults to the real one).
    loopback.visit = (fields = {}) => {
      const callback = new URL('http://127.0.0.1:40123/oauth/callback');
      for (const [key, value] of Object.entries({ state: loopback.state, ...fields })) {
        callback.searchParams.set(key, value);
      }
      const page = {};
      page.done = new Promise((resolve) => {
        loopback.handler(
          { method: 'GET', url: `${callback.pathname}${callback.search}` },
          {
            writeHead: (statusCode) => {
              page.statusCode = statusCode;
            },
            end: (body) => {
              page.body = String(body || '');
              resolve(page);
            },
          }
        );
      });
      return page;
    };
    loopback.openExternal = jest.fn(async (url) => {
      loopback.state = new URL(url).searchParams.get('state');
    });
    return loopback;
  }

  describe('browser sign-in timing', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    test('answers the browser only once the code is exchanged', async () => {
      const loopback = createFakeLoopback();
      let finishExchange;
      const pairing = authorizeWithLoopback({
        baseUrl: 'http://ha.local:8123',
        createServer: loopback.createServer,
        openExternal: loopback.openExternal,
        exchangeCode: () =>
          new Promise((resolve) => {
            finishExchange = resolve;
          }),
      });
      await flushPromises();

      const page = loopback.visit({ code: 'one-time-code' });
      await flushPromises();
      expect(page.statusCode).toBeUndefined();

      finishExchange({ saved: true });
      await expect(pairing).resolves.toEqual({ saved: true });
      await expect(page.done).resolves.toMatchObject({ statusCode: 200 });
      expect(page.body).toContain('HA Desktop Widget connected');
    });

    test('never tells the browser it connected when saving the connection failed', async () => {
      const loopback = createFakeLoopback();
      const failure = Object.assign(new Error('keyring locked'), { code: 'OAUTH_KEYRING_LOCKED' });
      const pairing = authorizeWithLoopback({
        baseUrl: 'http://ha.local:8123',
        createServer: loopback.createServer,
        openExternal: loopback.openExternal,
        exchangeCode: async () => {
          throw failure;
        },
      });
      await flushPromises();

      const page = loopback.visit({ code: 'one-time-code' });

      await expect(pairing).rejects.toBe(failure);
      await expect(page.done).resolves.toMatchObject({ statusCode: 500 });
      expect(page.body).toContain('Sign-in did not finish');
      expect(page.body).not.toContain('connected');
    });

    test('says which address it opened once the browser has been asked to open it', async () => {
      const loopback = createFakeLoopback();
      const onBrowserOpened = jest.fn();
      const pairing = authorizeWithLoopback({
        baseUrl: 'http://ha.local:8123',
        createServer: loopback.createServer,
        openExternal: loopback.openExternal,
        onBrowserOpened,
        exchangeCode: async () => ({}),
      });
      await flushPromises();

      expect(onBrowserOpened).toHaveBeenCalledTimes(1);
      const opened = new URL(onBrowserOpened.mock.calls[0][0]);
      expect(opened.origin + opened.pathname).toBe('http://ha.local:8123/auth/authorize');
      expect(opened.searchParams.get('client_id')).toBe('http://127.0.0.1:40123/');
      expect(onBrowserOpened.mock.calls[0][0]).toBe(loopback.openExternal.mock.calls[0][0]);

      loopback.visit({ code: 'one-time-code' });
      await pairing;
    });

    test('offers the sign-in address when no browser could be opened, and keeps waiting', async () => {
      const loopback = createFakeLoopback();
      const onBrowserOpened = jest.fn();
      const pairing = authorizeWithLoopback({
        baseUrl: 'http://ha.local:8123',
        createServer: loopback.createServer,
        openExternal: jest.fn(async (url) => {
          loopback.state = new URL(url).searchParams.get('state');
          throw new Error('xdg-open failed');
        }),
        onBrowserOpened,
        log: { warn: jest.fn() },
        exchangeCode: async ({ code }) => ({ code }),
      });
      await flushPromises();

      expect(onBrowserOpened).toHaveBeenCalledWith(expect.stringContaining('/auth/authorize?'), {
        browserFailed: true,
      });
      // The link copied into another browser still finishes the sign-in.
      loopback.visit({ code: 'pasted-link-code' });
      await expect(pairing).resolves.toEqual({ code: 'pasted-link-code' });
    });

    test('offers the sign-in address when the browser takes a while to say it opened', async () => {
      jest.useFakeTimers();
      const loopback = createFakeLoopback();
      const onBrowserOpened = jest.fn();
      const pairing = authorizeWithLoopback({
        baseUrl: 'http://ha.local:8123',
        createServer: loopback.createServer,
        openExternal: (url) => {
          loopback.state = new URL(url).searchParams.get('state');
          return new Promise(() => {});
        },
        onBrowserOpened,
        exchangeCode: async ({ code }) => ({ code }),
      });
      await flushPromises();
      expect(onBrowserOpened).not.toHaveBeenCalled();

      jest.advanceTimersByTime(3000);
      expect(onBrowserOpened).toHaveBeenCalledWith(expect.stringContaining('/auth/authorize?'), {
        browserFailed: false,
      });

      loopback.visit({ code: 'one-time-code' });
      await expect(pairing).resolves.toEqual({ code: 'one-time-code' });
    });

    test('still accepts an approval ten minutes in', async () => {
      jest.useFakeTimers();
      const loopback = createFakeLoopback();
      const pairing = authorizeWithLoopback({
        baseUrl: 'http://ha.local:8123',
        createServer: loopback.createServer,
        openExternal: loopback.openExternal,
        exchangeCode: async ({ code }) => ({ code }),
      });
      await flushPromises();

      jest.advanceTimersByTime(10 * 60 * 1000);
      const page = loopback.visit({ code: 'late-code' });

      await expect(pairing).resolves.toEqual({ code: 'late-code' });
      await expect(page.done).resolves.toMatchObject({ statusCode: 200 });
    });

    test('expires after fifteen minutes and tells a late browser so with a page', async () => {
      jest.useFakeTimers();
      const loopback = createFakeLoopback();
      const exchangeCode = jest.fn();
      const pairing = authorizeWithLoopback({
        baseUrl: 'http://ha.local:8123',
        createServer: loopback.createServer,
        openExternal: loopback.openExternal,
        exchangeCode,
      });
      const outcome = expect(pairing).rejects.toMatchObject({
        code: 'OAUTH_AUTHORIZATION_TIMEOUT',
      });
      await flushPromises();

      jest.advanceTimersByTime(15 * 60 * 1000);
      await outcome;

      const page = await loopback.visit({ code: 'too-late' }).done;
      expect(page.statusCode).toBe(410);
      expect(page.body).toContain('This sign-in expired');
      expect(exchangeCode).not.toHaveBeenCalled();
      // The listener does not keep the app running, and goes once nobody will come back to it.
      expect(loopback.unref).toHaveBeenCalled();
      expect(loopback.closed).toBe(false);
      jest.advanceTimersByTime(60 * 60 * 1000);
      expect(loopback.closed).toBe(true);
    });
  });

  test('abandons a pairing attempt and releases the loopback port when cancelled', async () => {
    const controller = new AbortController();
    const exchangeCode = jest.fn();
    let callbackOrigin;

    await expect(
      authorizeWithLoopback({
        baseUrl: 'http://ha.local:8123',
        signal: controller.signal,
        timeoutMs: 20000,
        openExternal: async (rawAuthorizationUrl) => {
          const authorizationUrl = new URL(rawAuthorizationUrl);
          callbackOrigin = new URL(authorizationUrl.searchParams.get('redirect_uri')).origin;
          controller.abort();
        },
        exchangeCode,
      })
    ).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });

    expect(exchangeCode).not.toHaveBeenCalled();
    await expect(requestCallback(`${callbackOrigin}/oauth/callback`)).rejects.toMatchObject({
      code: 'ECONNREFUSED',
    });
  });

  test('rejects immediately when pairing starts with an already-cancelled signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const openExternal = jest.fn();

    await expect(
      authorizeWithLoopback({
        baseUrl: 'http://ha.local:8123',
        signal: controller.signal,
        openExternal,
        exchangeCode: jest.fn(),
      })
    ).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
    expect(openExternal).not.toHaveBeenCalled();
  });

  test('cancelPairing only reports work when a pairing attempt is in flight', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    let releaseBrowser;
    const browserOpened = new Promise((resolve) => {
      releaseBrowser = resolve;
    });
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal: jest.fn(async () => {
        releaseBrowser();
      }),
      postForm: jest.fn(),
      isSecureStorageAvailable: () => true,
    });

    expect(client.cancelPairing()).toBe(false);

    const pairing = client.pair('http://ha.local:8123');
    pairing.catch(() => {});
    await browserOpened;

    expect(client.cancelPairing()).toBe(true);
    expect(client.cancelPairing()).toBe(false);
    await expect(pairing).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
    expect(client.cancelPairing()).toBe(false);
  });

  test('pairing again right after a cancel starts a new pairing instead of joining the canceled one', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    const openedUrls = [];
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal: jest.fn(async (url) => {
        openedUrls.push(new URL(url).origin);
      }),
      postForm: jest.fn(),
      isSecureStorageAvailable: () => true,
    });
    const waitForBrowser = async (count) => {
      for (let attempt = 0; attempt < 50 && openedUrls.length < count; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };

    const first = client.pair('http://ha.local:8123');
    first.catch(() => {});
    await waitForBrowser(1);
    expect(client.cancelPairing()).toBe(true);
    // Before the canceled pairing has settled.
    const retry = client.pair('http://ha.local:8123');
    retry.catch(() => {});

    await expect(first).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
    await waitForBrowser(2);
    expect(openedUrls).toEqual(['http://ha.local:8123', 'http://ha.local:8123']);
    expect(client.pairingPromise).not.toBeNull();

    expect(client.cancelPairing()).toBe(true);
    await expect(retry).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
    expect(client.pairingPromise).toBeNull();
  });

  test('pairing with another URL replaces the waiting pairing instead of joining it', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    const openedUrls = [];
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal: jest.fn(async (url) => {
        openedUrls.push(new URL(url).origin);
      }),
      postForm: jest.fn(),
      isSecureStorageAvailable: () => true,
    });
    const waitForBrowser = async (count) => {
      for (let attempt = 0; attempt < 50 && openedUrls.length < count; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    };

    const first = client.pair('http://old.local:8123');
    first.catch(() => {});
    await waitForBrowser(1);
    const joined = client.pair('old.local:8123');
    joined.catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(openedUrls).toEqual(['http://old.local:8123']);

    const second = client.pair('http://new.local:8123');
    second.catch(() => {});
    await expect(first).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
    await expect(joined).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
    await waitForBrowser(2);
    expect(openedUrls).toEqual(['http://old.local:8123', 'http://new.local:8123']);
    expect(client.pairingBaseUrl).toBe('http://new.local:8123');

    expect(client.cancelPairing()).toBe(true);
    await expect(second).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
    expect(client.pairingPromise).toBeNull();
  });

  test('signs in at the address the Address check ended at after redirects', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    const openedUrls = [];
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal: jest.fn(async (url) => {
        openedUrls.push(new URL(url).origin);
      }),
      postForm: jest.fn(),
      checkAddress: jest.fn(async () => ({ baseUrl: 'https://ha.example.com' })),
      isSecureStorageAvailable: () => true,
    });

    const pairing = client.pair('http://ha.local:8123');
    pairing.catch(() => {});
    for (let attempt = 0; attempt < 50 && openedUrls.length < 1; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    expect(openedUrls).toEqual(['https://ha.example.com']);
    client.cancelPairing();
    await expect(pairing).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
  });

  test('reports its progress and opens only its own sign-in address again', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    const openExternal = jest.fn(async () => {});
    const progress = [];
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal,
      postForm: jest.fn(),
      checkAddress: jest.fn(async (baseUrl) => ({ baseUrl })),
      isSecureStorageAvailable: () => true,
      onPairingProgress: (event) => progress.push(event),
    });
    await expect(client.reopenPairingBrowser()).resolves.toBe(false);

    const pairing = client.pair('http://ha.local:8123');
    pairing.catch(() => {});
    for (let attempt = 0; attempt < 50 && progress.length < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    expect(progress.map((event) => event.stage)).toEqual([
      'checking-address',
      'waiting-for-approval',
    ]);
    expect(progress[1].browserFailed).toBe(false);
    const { authorizationUrl } = progress[1];
    expect(authorizationUrl).toBe(openExternal.mock.calls[0][0]);
    expect(authorizationUrl).toMatch(/^http:\/\/ha\.local:8123\/auth\/authorize\?/);

    await expect(client.reopenPairingBrowser()).resolves.toBe(true);
    expect(openExternal).toHaveBeenCalledTimes(2);
    expect(openExternal.mock.calls[1][0]).toBe(authorizationUrl);

    // A window that asks for the same sign-in again is told where it has got to.
    const joined = client.pair('http://ha.local:8123');
    joined.catch(() => {});
    await flushPromises();
    expect(progress).toHaveLength(3);
    expect(progress[2]).toEqual(progress[1]);

    client.cancelPairing();
    await expect(pairing).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
    await expect(client.reopenPairingBrowser()).resolves.toBe(false);
    expect(progress).toHaveLength(3);
  });

  test('does not open a browser for a server that cannot be reached', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    const openExternal = jest.fn();
    const checkAddress = jest.fn(async () => {
      const error = new Error('Could not reach Home Assistant at that URL');
      error.code = 'OAUTH_SERVER_UNREACHABLE';
      throw error;
    });
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal,
      postForm: jest.fn(),
      checkAddress,
      isSecureStorageAvailable: () => true,
    });

    await expect(client.pair('127.0.0.1:1')).rejects.toMatchObject({
      code: 'OAUTH_SERVER_UNREACHABLE',
    });
    expect(checkAddress).toHaveBeenCalledWith('http://127.0.0.1:1', expect.any(AbortSignal));
    expect(openExternal).not.toHaveBeenCalled();
  });

  describe('server probe', () => {
    const EventEmitter = require('events');
    const HA_PROVIDERS = JSON.stringify({
      providers: [{ name: 'Home Assistant Local', type: 'homeassistant', id: null }],
      preselect_remember_me: true,
    });

    // A fake Electron net whose server is scripted per URL. Each route is one of:
    //   { status, body }        an answer
    //   { redirect: url }       a redirect (the request follows it, as with redirect: 'manual')
    //   { error: 'net::ERR_...' } a failed request
    //   'hang'                  no answer at all
    const createNet = (routes) => {
      const requests = [];
      const net = {
        request: jest.fn(({ url }) => {
          const request = new EventEmitter();
          request.url = url;
          request.setHeader = jest.fn();
          request.abort = jest.fn();
          const answer = (target) => {
            const route = routes[target] ?? { error: 'net::ERR_CONNECTION_REFUSED' };
            if (route === 'hang') return;
            if (route.error) {
              request.emit('error', new Error(route.error));
              return;
            }
            if (route.redirect) {
              request.followRedirect = jest.fn(() => answer(route.redirect));
              request.emit('redirect', 302, 'GET', route.redirect);
              return;
            }
            const response = new EventEmitter();
            response.statusCode = route.status;
            request.emit('response', response);
            if (route.body) response.emit('data', Buffer.from(route.body));
            response.emit('end');
          };
          request.end = jest.fn(() => answer(url));
          requests.push(request);
          return request;
        }),
      };
      return { net, requests };
    };

    const probe = (routes, baseUrl, options) =>
      checkHomeAssistantAddress(createNet(routes).net, baseUrl, options);

    test('finds Home Assistant by its JSON answer and checks the providers path', async () => {
      const { net, requests } = createNet({
        'http://ha.local:8123/auth/providers': { status: 200, body: HA_PROVIDERS },
      });
      await expect(checkHomeAssistantAddress(net, 'http://ha.local:8123')).resolves.toEqual({
        baseUrl: 'http://ha.local:8123',
      });
      expect(net.request).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'GET', url: 'http://ha.local:8123/auth/providers' })
      );
      expect(requests[0].abort).toHaveBeenCalled();
    });

    test('accepts the list older Home Assistant releases answer with', async () => {
      await expect(
        probe(
          { 'http://ha.local:8123/auth/providers': { status: 200, body: '[]' } },
          'http://ha.local:8123'
        )
      ).resolves.toEqual({ baseUrl: 'http://ha.local:8123' });
    });

    test('finds a Home Assistant whose onboarding is not finished, which answers 400', async () => {
      await expect(
        probe(
          {
            'http://ha.local:8123/auth/providers': {
              status: 400,
              body: JSON.stringify({
                message: 'Onboarding not finished',
                code: 'onboarding_required',
              }),
            },
          },
          'http://ha.local:8123'
        )
      ).resolves.toEqual({ baseUrl: 'http://ha.local:8123' });
    });

    test('tries the other scheme on the address a redirect led to, not the typed one', async () => {
      await expect(
        probe(
          {
            'http://ha.local:8123/auth/providers': {
              redirect: 'https://ha.example.com:8443/auth/providers',
            },
            'https://ha.example.com:8443/auth/providers': { error: 'net::ERR_SSL_PROTOCOL_ERROR' },
            'http://ha.example.com:8443/auth/providers': { status: 200, body: HA_PROVIDERS },
          },
          'http://ha.local:8123'
        )
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_NEEDS_HTTP' });
    });

    test('reports where redirects ended, so sign-in goes straight there', async () => {
      await expect(
        probe(
          {
            'http://ha.local:8123/auth/providers': {
              redirect: 'https://ha.example.com/auth/providers',
            },
            'https://ha.example.com/auth/providers': { status: 200, body: HA_PROVIDERS },
          },
          'http://ha.local:8123'
        )
      ).resolves.toEqual({ baseUrl: 'https://ha.example.com' });
    });

    test.each([
      ['a router page', { status: 200, body: '<!doctype html><title>Router</title>' }],
      ['a missing page', { status: 404, body: 'Not found' }],
      ['an empty answer', { status: 200 }],
    ])('says something else answers when it is %s', async (_, route) => {
      await expect(
        probe({ 'http://192.168.1.1:80/auth/providers': route }, 'http://192.168.1.1:80')
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_NOT_HOME_ASSISTANT' });
    });

    test('says a gateway answered when a redirect leads off to its sign-in page', async () => {
      await expect(
        probe(
          {
            'https://ha.example.com/auth/providers': {
              redirect: 'https://team.cloudflareaccess.com/cdn-cgi/access/login',
            },
            'https://team.cloudflareaccess.com/cdn-cgi/access/login': {
              status: 200,
              body: '<!doctype html><title>Sign in</title>',
            },
          },
          'https://ha.example.com'
        )
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_ANSWERED_BY_GATEWAY' });
    });

    test('stops following a redirect loop', async () => {
      await expect(
        probe(
          {
            'http://ha.local:8123/auth/providers': { redirect: 'http://ha.local:8123/a' },
            'http://ha.local:8123/a': { redirect: 'http://ha.local:8123/auth/providers' },
          },
          'http://ha.local:8123'
        )
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_NOT_HOME_ASSISTANT' });
    });

    test('names an untrusted certificate', async () => {
      await expect(
        probe(
          {
            'https://ha.local:8123/auth/providers': { error: 'net::ERR_CERT_AUTHORITY_INVALID' },
          },
          'https://ha.local:8123'
        )
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_CERTIFICATE_UNTRUSTED' });
    });

    test.each([
      ['answers with Home Assistant', { status: 200, body: HA_PROVIDERS }],
      ['has a self-signed certificate', { error: 'net::ERR_CERT_AUTHORITY_INVALID' }],
    ])('says to use https when http:// was typed for a port that %s', async (_, httpsRoute) => {
      await expect(
        probe(
          {
            'http://ha.local:8123/auth/providers': { error: 'net::ERR_EMPTY_RESPONSE' },
            'https://ha.local:8123/auth/providers': httpsRoute,
          },
          'http://ha.local:8123'
        )
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_NEEDS_HTTPS' });
    });

    test('says to use https when a proxy answers plain http on its https port with 400', async () => {
      await expect(
        probe(
          {
            'http://ha.local:8443/auth/providers': {
              status: 400,
              body: 'The plain HTTP request was sent to HTTPS port',
            },
            'https://ha.local:8443/auth/providers': { status: 200, body: HA_PROVIDERS },
          },
          'http://ha.local:8443'
        )
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_NEEDS_HTTPS' });
    });

    test('says to use http when https:// was typed for a plain port', async () => {
      await expect(
        probe(
          {
            'https://ha.local:8123/auth/providers': { error: 'net::ERR_SSL_PROTOCOL_ERROR' },
            'http://ha.local:8123/auth/providers': { status: 200, body: HA_PROVIDERS },
          },
          'https://ha.local:8123'
        )
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_NEEDS_HTTP' });
    });

    test('calls a failed handshake a secure connection problem when http does not help', async () => {
      await expect(
        probe(
          { 'https://ha.local:8123/auth/providers': { error: 'net::ERR_SSL_PROTOCOL_ERROR' } },
          'https://ha.local:8123'
        )
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_TLS_FAILED' });
    });

    test('does not try the other scheme without a port, which would be another server', async () => {
      const { net } = createNet({
        'http://ha.local/auth/providers': { error: 'net::ERR_EMPTY_RESPONSE' },
      });
      await expect(checkHomeAssistantAddress(net, 'http://ha.local')).rejects.toMatchObject({
        code: 'OAUTH_SERVER_UNREACHABLE_BOTH_PORTS',
      });
      expect(net.request.mock.calls.map(([options]) => options.url)).toEqual([
        'http://ha.local/auth/providers',
        'http://ha.local:8123/auth/providers',
      ]);
    });

    describe("Home Assistant's other port", () => {
      test.each([
        // Typed without a port; Home Assistant is on 8123, as before 2026.8 and in a container.
        ['http://192.168.1.10', 'http://192.168.1.10:8123', 'refused'],
        ['https://ha.example.com', 'https://ha.example.com:8123', 'refused'],
        ['http://[fe80::1]', 'http://[fe80::1]:8123', 'refused'],
        ['http://192.168.1.10', 'http://192.168.1.10:8123', 'timed out'],
        // A router's own page on port 80 is not Home Assistant either.
        ['http://192.168.1.10', 'http://192.168.1.10:8123', 'a router page'],
        // Typed with 8123 out of habit; Home Assistant OS since 2026.8 answers without a port.
        ['http://homeassistant.local:8123', 'http://homeassistant.local', 'refused'],
      ])('finds %p at %p when the typed one is %s', async (typed, found, firstAnswer) => {
        const first = {
          refused: { error: 'net::ERR_CONNECTION_REFUSED' },
          'timed out': 'hang',
          'a router page': { status: 200, body: '<html>Router login</html>' },
        }[firstAnswer];
        const { net } = createNet({
          [`${typed}/auth/providers`]: first,
          [`${found}/auth/providers`]: { status: 200, body: HA_PROVIDERS },
        });
        await expect(checkHomeAssistantAddress(net, typed, { timeoutMs: 10 })).resolves.toEqual({
          baseUrl: found,
        });
      });

      test('says nothing answered with or without 8123 when neither port does', async () => {
        const { net } = createNet({});
        await expect(checkHomeAssistantAddress(net, 'http://192.168.1.10')).rejects.toMatchObject({
          code: 'OAUTH_SERVER_UNREACHABLE_BOTH_PORTS',
        });
        expect(net.request).toHaveBeenCalledTimes(2);
      });

      test('says it could not reach 8123 when only some other web server answers without it', async () => {
        // The right address, typed while Home Assistant is down, on a host with a page on port 80.
        const { net } = createNet({
          'http://192.168.1.10/auth/providers': { status: 200, body: '<html>Router</html>' },
        });
        await expect(
          checkHomeAssistantAddress(net, 'http://192.168.1.10:8123')
        ).rejects.toMatchObject({ code: 'OAUTH_SERVER_UNREACHABLE' });
      });

      test('keeps saying it is not Home Assistant when the other port has nothing', async () => {
        const { net } = createNet({
          'http://192.168.1.10/auth/providers': { status: 200, body: '<html>Router</html>' },
        });
        await expect(checkHomeAssistantAddress(net, 'http://192.168.1.10')).rejects.toMatchObject({
          code: 'OAUTH_SERVER_NOT_HOME_ASSISTANT',
        });
        expect(net.request).toHaveBeenCalledTimes(2);
      });

      test.each([
        [
          'a port chosen on purpose',
          'http://ha.local:8124',
          { error: 'net::ERR_CONNECTION_REFUSED' },
        ],
        [
          'a name nothing resolves',
          'http://homeassistant.invalid',
          { error: 'net::ERR_NAME_NOT_RESOLVED' },
        ],
        [
          'an untrusted certificate',
          'https://ha.example.com',
          { error: 'net::ERR_CERT_AUTHORITY_INVALID' },
        ],
        ['a failed handshake', 'https://ha.example.com', { error: 'net::ERR_SSL_PROTOCOL_ERROR' }],
      ])('does not try the other port after %s', async (_, typed, firstAnswer) => {
        const { net } = createNet({ [`${typed}/auth/providers`]: firstAnswer });
        await expect(checkHomeAssistantAddress(net, typed)).rejects.toBeTruthy();
        expect(net.request).toHaveBeenCalledTimes(1);
      });

      test.each([
        [
          'uses https there',
          'http://192.168.1.10',
          {
            'http://192.168.1.10:8123/auth/providers': { error: 'net::ERR_EMPTY_RESPONSE' },
            'https://192.168.1.10:8123/auth/providers': { status: 200, body: HA_PROVIDERS },
          },
          'OAUTH_SERVER_NEEDS_HTTPS',
        ],
        [
          'has a certificate this computer does not trust',
          'https://192.168.1.10',
          {
            'https://192.168.1.10:8123/auth/providers': {
              error: 'net::ERR_CERT_AUTHORITY_INVALID',
            },
          },
          'OAUTH_SERVER_CERTIFICATE_UNTRUSTED',
        ],
        [
          'is not Home Assistant',
          'http://192.168.1.10',
          {
            'http://192.168.1.10:8123/auth/providers': { status: 200, body: '<html>NAS</html>' },
          },
          'OAUTH_SERVER_NOT_HOME_ASSISTANT',
        ],
      ])('says what answered on the other port when it %s', async (_, typed, routes, code) => {
        await expect(probe(routes, typed)).rejects.toMatchObject({ code });
      });

      test('does not try the other port when a redirect led to another host that failed', async () => {
        const { net } = createNet({
          'https://ha.example.com/auth/providers': { redirect: 'https://auth.example.net/' },
        });
        await expect(
          checkHomeAssistantAddress(net, 'https://ha.example.com')
        ).rejects.toMatchObject({ code: 'OAUTH_SERVER_UNREACHABLE' });
        expect(net.request).toHaveBeenCalledTimes(1);
      });

      test('does not try the other port when a redirect left for a gateway', async () => {
        const { net } = createNet({
          'https://ha.example.com/auth/providers': {
            redirect: 'https://gateway.example.net/login',
          },
          'https://gateway.example.net/login': { status: 200, body: '<html>Sign in</html>' },
        });
        await expect(
          checkHomeAssistantAddress(net, 'https://ha.example.com')
        ).rejects.toMatchObject({ code: 'OAUTH_SERVER_ANSWERED_BY_GATEWAY' });
        expect(net.request).toHaveBeenCalledTimes(1);
      });
    });

    test('reports a connection failure as an unreachable server', async () => {
      await expect(
        probe(
          {
            'http://homeassistant.invalid:8123/auth/providers': {
              error: 'net::ERR_NAME_NOT_RESOLVED',
            },
          },
          'http://homeassistant.invalid:8123'
        )
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_UNREACHABLE' });
    });

    test('gives up on a server that never answers', async () => {
      const { net, requests } = createNet({ 'http://10.255.255.1:8124/auth/providers': 'hang' });
      await expect(
        checkHomeAssistantAddress(net, 'http://10.255.255.1:8124', { timeoutMs: 10 })
      ).rejects.toMatchObject({ code: 'OAUTH_SERVER_UNREACHABLE' });
      expect(requests[0].abort).toHaveBeenCalled();
    });

    test('stops when the pairing is canceled', async () => {
      const { net, requests } = createNet({ 'http://ha.local:8123/auth/providers': 'hang' });
      const controller = new AbortController();
      const pending = checkHomeAssistantAddress(net, 'http://ha.local:8123', {
        signal: controller.signal,
      });
      controller.abort();
      await expect(pending).rejects.toMatchObject({ code: 'OAUTH_AUTHORIZATION_CANCELED' });
      expect(requests[0].abort).toHaveBeenCalled();
    });
  });

  test('validates successful and rejected token responses', () => {
    expect(
      parseTokenResponse(
        {
          status: 200,
          body: JSON.stringify({
            access_token: 'access',
            refresh_token: 'refresh',
            expires_in: 1800,
          }),
        },
        { requireRefreshToken: true }
      )
    ).toEqual({ accessToken: 'access', refreshToken: 'refresh', expiresIn: 1800 });

    expect(() =>
      parseTokenResponse({ status: 400, body: JSON.stringify({ error: 'invalid_grant' }) })
    ).toThrow(expect.objectContaining({ code: 'OAUTH_INVALID_GRANT' }));
    expect(() =>
      parseTokenResponse({ status: 200, body: JSON.stringify({ access_token: 'access' }) })
    ).toThrow(expect.objectContaining({ code: 'OAUTH_TOKEN_RESPONSE' }));
    // An access gateway's sign-in page, or a redirect that turned the POST into a GET.
    expect(() =>
      parseTokenResponse({ status: 200, body: '<!doctype html><title>Sign in</title>' })
    ).toThrow(expect.objectContaining({ code: 'OAUTH_TOKEN_NOT_HOME_ASSISTANT' }));
  });

  test('stores only an encrypted refresh token and restores an in-memory access token', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    const safeStorage = createSafeStorage();
    const postForm = jest.fn(async (_url, fields) => ({
      status: 200,
      body: JSON.stringify({
        access_token: `access-for-${fields.refresh_token}`,
        expires_in: 1800,
      }),
    }));
    const client = new HomeAssistantOAuthClient({
      safeStorage,
      platform: 'linux',
      userDataPath,
      openExternal: jest.fn(),
      postForm,
      isSecureStorageAvailable: () => true,
      now: () => 1000,
    });

    client.writeCredentials({
      baseUrl: 'https://ha.example.test',
      clientId: 'http://127.0.0.1:40123/',
      redirectUri: 'http://127.0.0.1:40123/oauth/callback',
      refreshToken: 'refresh-secret',
    });

    const credentialsBody = fs.readFileSync(
      path.join(userDataPath, OAUTH_CREDENTIALS_FILE),
      'utf8'
    );
    expect(credentialsBody).not.toContain('refresh-secret');
    expect(credentialsBody).not.toContain('access-for-');
    if (process.platform !== 'win32') {
      expect(fs.statSync(path.join(userDataPath, OAUTH_CREDENTIALS_FILE)).mode & 0o777).toBe(0o600);
    }

    const restored = await client.restore();
    expect(restored).toEqual({
      baseUrl: 'https://ha.example.test',
      accessToken: 'access-for-refresh-secret',
      expiresAt: 1801000,
      authorizationId: expect.stringMatching(/^[0-9a-f]{16}$/),
    });
    expect(restored.authorizationId).not.toContain('refresh-secret');
    expect(postForm).toHaveBeenCalledWith('https://ha.example.test/auth/token', {
      grant_type: 'refresh_token',
      refresh_token: 'refresh-secret',
      client_id: 'http://127.0.0.1:40123/',
    });
  });

  test('keeps one authorization id while the access token rotates', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    let issued = 0;
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal: jest.fn(),
      postForm: jest.fn(async () => ({
        status: 200,
        body: JSON.stringify({ access_token: `access-${(issued += 1)}`, expires_in: 1800 }),
      })),
      isSecureStorageAvailable: () => true,
    });
    const credentials = {
      baseUrl: 'https://ha.example.test',
      clientId: 'http://127.0.0.1:40123/',
      redirectUri: 'http://127.0.0.1:40123/oauth/callback',
      refreshToken: 'refresh-one',
    };
    client.writeCredentials(credentials);

    const first = await client.restore();
    const second = await client.refresh();
    expect(second.accessToken).not.toBe(first.accessToken);
    expect(second.authorizationId).toBe(first.authorizationId);

    client.writeCredentials({ ...credentials, refreshToken: 'refresh-two' });
    const reauthorized = await client.refresh();
    expect(reauthorized.authorizationId).not.toBe(first.authorizationId);
  });

  test('refuses to read or write OAuth credentials without secure storage', () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal: jest.fn(),
      postForm: jest.fn(),
      isSecureStorageAvailable: () => false,
    });

    expect(() => client.readCredentials()).toThrow(
      expect.objectContaining({ code: 'OAUTH_SECURE_STORAGE_UNAVAILABLE' })
    );
    expect(() =>
      client.writeCredentials({
        baseUrl: 'https://ha.example.test',
        refreshToken: 'secret',
      })
    ).toThrow(expect.objectContaining({ code: 'OAUTH_SECURE_STORAGE_UNAVAILABLE' }));
  });

  test('keeps a new authorization saved while the refresh of the old one is rejected', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    let rejectRefresh;
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal: jest.fn(),
      postForm: jest.fn(
        () =>
          new Promise((resolve) => {
            rejectRefresh = () =>
              resolve({ status: 400, body: JSON.stringify({ error: 'invalid_grant' }) });
          })
      ),
      isSecureStorageAvailable: () => true,
    });
    const credentials = (refreshToken) => ({
      baseUrl: 'https://ha.example.test',
      clientId: 'http://127.0.0.1:40123/',
      redirectUri: 'http://127.0.0.1:40123/oauth/callback',
      refreshToken,
    });
    client.writeCredentials(credentials('old-refresh'));

    const refresh = client.refresh();
    refresh.catch(() => {});
    // A re-pairing finishes while the old token's refresh is still waiting on Home Assistant.
    client.writeCredentials(credentials('new-refresh'));
    rejectRefresh();

    await expect(refresh).rejects.toMatchObject({ code: 'OAUTH_INVALID_GRANT' });
    expect(client.readCredentials()).toMatchObject({ refreshToken: 'new-refresh' });
  });

  test('clears an invalid refresh grant and revokes locally even when Home Assistant is offline', async () => {
    const userDataPath = createTemporaryDirectory();
    temporaryDirectories.push(userDataPath);
    const client = new HomeAssistantOAuthClient({
      safeStorage: createSafeStorage(),
      platform: 'linux',
      userDataPath,
      openExternal: jest.fn(),
      postForm: jest.fn(async () => ({
        status: 400,
        body: JSON.stringify({ error: 'invalid_grant' }),
      })),
      isSecureStorageAvailable: () => true,
    });
    client.writeCredentials({
      baseUrl: 'https://ha.example.test',
      clientId: 'http://127.0.0.1:40123/',
      redirectUri: 'http://127.0.0.1:40123/oauth/callback',
      refreshToken: 'expired-refresh',
    });

    await expect(client.restore()).rejects.toMatchObject({ code: 'OAUTH_INVALID_GRANT' });
    expect(fs.existsSync(path.join(userDataPath, OAUTH_CREDENTIALS_FILE))).toBe(false);

    client.writeCredentials({
      baseUrl: 'https://ha.example.test',
      clientId: 'http://127.0.0.1:40123/',
      redirectUri: 'http://127.0.0.1:40123/oauth/callback',
      refreshToken: 'another-refresh',
    });
    client.postForm = jest.fn(async () => {
      throw new Error('offline');
    });
    await expect(client.revoke()).resolves.toMatchObject({
      success: true,
      revokedRemotely: false,
    });
    expect(fs.existsSync(path.join(userDataPath, OAUTH_CREDENTIALS_FILE))).toBe(false);
  });
  // A Linux desktop with no keyring, whose user chose to keep the sign-in anyway: the authorization
  // goes to the Unprotected sign-in instead of the sealed credentials file.
  describe('without a keyring', () => {
    const credentials = (refreshToken = 'refresh-one') => ({
      baseUrl: 'https://ha.example.test',
      clientId: 'http://127.0.0.1:40123/',
      redirectUri: 'http://127.0.0.1:40123/oauth/callback',
      refreshToken,
    });
    const tokens = { accessToken: 'access-one', expiresIn: 1800 };
    const refreshed = async () => ({
      status: 200,
      body: JSON.stringify({ access_token: 'access-two', expires_in: 1800 }),
    });

    // One profile folder across "starts": each call is the client a new start would create.
    function createProfile() {
      const userDataPath = createTemporaryDirectory();
      temporaryDirectories.push(userDataPath);
      const state = { keyring: false, keeps: true };
      const start = (overrides = {}) =>
        new HomeAssistantOAuthClient({
          safeStorage: createSafeStorage(),
          platform: 'linux',
          userDataPath,
          openExternal: jest.fn(),
          postForm: jest.fn(refreshed),
          isSecureStorageAvailable: () => state.keyring,
          unprotectedSignIn: createUnprotectedSignIn({ userDataPath }),
          keepsSignInWithoutKeyring: () => state.keeps,
          log: { warn: jest.fn() },
          ...overrides,
        });
      return {
        state,
        start,
        unprotectedPath: path.join(userDataPath, UNPROTECTED_SIGN_IN_FILE),
        sealedPath: path.join(userDataPath, OAUTH_CREDENTIALS_FILE),
      };
    }

    test('keeps the authorization for the next start once the choice is made', async () => {
      const profile = createProfile();
      await profile.start().commitPairingSession(credentials(), tokens);

      expect(fs.existsSync(profile.sealedPath)).toBe(false);
      if (process.platform !== 'win32') {
        expect(fs.statSync(profile.unprotectedPath).mode & 0o777).toBe(0o600);
      }

      const nextStart = profile.start();
      await expect(nextStart.restore()).resolves.toMatchObject({ accessToken: 'access-two' });
      expect(nextStart.postForm).toHaveBeenCalledWith(
        'https://ha.example.test/auth/token',
        expect.objectContaining({ refresh_token: 'refresh-one' })
      );
    });

    test('keeps nothing, and refuses to pair, while the choice is not made', async () => {
      const profile = createProfile();
      profile.state.keeps = false;
      const client = profile.start();

      await expect(client.pair('https://ha.example.test')).rejects.toMatchObject({
        code: 'OAUTH_SECURE_STORAGE_UNAVAILABLE',
      });
      expect(client.openExternal).not.toHaveBeenCalled();
      expect(() => client.writeCredentials(credentials())).toThrow(
        expect.objectContaining({ code: 'OAUTH_SECURE_STORAGE_UNAVAILABLE' })
      );
      expect(fs.existsSync(profile.unprotectedPath)).toBe(false);
    });

    test('does not read an authorization left in the file once the choice is off', async () => {
      const profile = createProfile();
      await profile.start().commitPairingSession(credentials(), tokens);
      profile.state.keeps = false;

      expect(() => profile.start().readCredentials()).toThrow(
        expect.objectContaining({ code: 'OAUTH_SECURE_STORAGE_UNAVAILABLE' })
      );
    });

    test('moves the authorization into the keyring, and deletes the file, once one is available', async () => {
      const profile = createProfile();
      await profile.start().commitPairingSession(credentials(), tokens);
      profile.state.keyring = true;
      // Moved whether or not the choice still stands.
      profile.state.keeps = false;

      const nextStart = profile.start();
      await expect(nextStart.restore()).resolves.toMatchObject({ accessToken: 'access-two' });

      expect(fs.existsSync(profile.unprotectedPath)).toBe(false);
      expect(fs.readFileSync(profile.sealedPath, 'utf8')).not.toContain('refresh-one');
      expect(nextStart.readCredentials()).toMatchObject({ refreshToken: 'refresh-one' });
    });

    test('replaces an older sealed authorization with the one last used', async () => {
      const profile = createProfile();
      profile.state.keyring = true;
      profile.start().writeCredentials(credentials('sealed-earlier'));
      profile.state.keyring = false;
      await profile.start().commitPairingSession(credentials('kept-later'), tokens);
      profile.state.keyring = true;

      expect(profile.start().readCredentials()).toMatchObject({ refreshToken: 'kept-later' });
      expect(fs.existsSync(profile.unprotectedPath)).toBe(false);
    });

    test('keeps using the file, and leaves it for the next start, when the keyring will not take it', () => {
      const profile = createProfile();
      profile.start().writeCredentials(credentials());
      profile.state.keyring = true;
      const safeStorage = createSafeStorage();
      safeStorage.encryptString.mockImplementation(() => {
        throw new Error('keyring refused');
      });

      expect(profile.start({ safeStorage }).readCredentials()).toEqual(credentials());
      expect(fs.existsSync(profile.unprotectedPath)).toBe(true);
      // Not once the choice is off: the file is then no longer this setup's sign-in.
      profile.state.keeps = false;
      expect(profile.start({ safeStorage }).readCredentials()).toBeNull();
    });

    test('uses the one last used, not an older sealed one, while the keyring will not take it', () => {
      const profile = createProfile();
      profile.state.keyring = true;
      profile.start().writeCredentials(credentials('sealed-earlier'));
      profile.state.keyring = false;
      profile.start().writeCredentials(credentials('kept-later'));
      profile.state.keyring = true;
      const safeStorage = createSafeStorage();
      safeStorage.encryptString.mockImplementation(() => {
        throw new Error('keyring refused');
      });

      const client = profile.start({ safeStorage });
      expect(client.readCredentials()).toMatchObject({ refreshToken: 'kept-later' });
      expect(fs.existsSync(profile.unprotectedPath)).toBe(true);
      expect(client.log.warn).toHaveBeenCalledWith(
        'Could not move the Home Assistant authorization into the keyring:',
        'keyring refused'
      );
    });

    test('leaves an access token in the file alone', () => {
      const profile = createProfile();
      const unprotectedSignIn = createUnprotectedSignIn({
        userDataPath: path.dirname(profile.unprotectedPath),
      });
      unprotectedSignIn.write({ kind: 'token', token: 'long-lived' });

      const client = profile.start({ unprotectedSignIn });
      expect(client.readCredentials()).toBeNull();
      client.clearCredentials();
      profile.state.keyring = true;
      expect(profile.start({ unprotectedSignIn }).readCredentials()).toBeNull();

      expect(unprotectedSignIn.read()).toEqual({ kind: 'token', token: 'long-lived' });
    });

    test('refuses an authorization in the file that this app could not have written', () => {
      const profile = createProfile();
      createUnprotectedSignIn({ userDataPath: path.dirname(profile.unprotectedPath) }).write({
        kind: 'oauth',
        ...credentials(),
        clientId: 'https://elsewhere.example/',
      });

      expect(() => profile.start().readCredentials()).toThrow(
        expect.objectContaining({ code: 'OAUTH_STORE_INVALID' })
      );
      // With a keyring it is not moved there either: it is deleted.
      profile.state.keyring = true;
      expect(profile.start().readCredentials()).toBeNull();
      expect(fs.existsSync(profile.unprotectedPath)).toBe(false);
    });

    test('deletes the file when the authorization is disconnected', async () => {
      const profile = createProfile();
      const client = profile.start({ postForm: jest.fn(async () => ({ status: 200, body: '' })) });
      await client.commitPairingSession(credentials(), tokens);

      await expect(client.revoke()).resolves.toMatchObject({ success: true });

      expect(client.postForm).toHaveBeenCalledWith('https://ha.example.test/auth/revoke', {
        token: 'refresh-one',
      });
      expect(fs.existsSync(profile.unprotectedPath)).toBe(false);
    });

    test('puts back what the file held when the new authorization cannot be saved to the config', async () => {
      const profile = createProfile();
      const unprotectedSignIn = createUnprotectedSignIn({
        userDataPath: path.dirname(profile.unprotectedPath),
      });
      unprotectedSignIn.write({ kind: 'token', token: 'long-lived' });
      const client = profile.start({ unprotectedSignIn });

      await expect(
        client.commitPairingSession(credentials(), tokens, async () => {
          throw new Error('config not saved');
        })
      ).rejects.toThrow('config not saved');

      expect(unprotectedSignIn.read()).toEqual({ kind: 'token', token: 'long-lived' });
      expect(client.publicSession()).toBeNull();
    });

    test('saves the running session again when the choice is turned back on', async () => {
      const profile = createProfile();
      const client = profile.start();
      await client.commitPairingSession(credentials(), tokens);
      // Turning the choice off deletes the file, through the store main shares with the client.
      profile.state.keeps = false;
      client.unprotectedSignIn.clear();
      expect(fs.existsSync(profile.unprotectedPath)).toBe(false);
      // Nothing to save while the choice is off.
      expect(() => client.keepSessionCredentials()).toThrow(
        expect.objectContaining({ code: 'OAUTH_SECURE_STORAGE_UNAVAILABLE' })
      );

      profile.state.keeps = true;
      expect(client.keepSessionCredentials()).toBe(true);

      if (process.platform !== 'win32') {
        expect(fs.statSync(profile.unprotectedPath).mode & 0o777).toBe(0o600);
      }
      await expect(profile.start().restore()).resolves.toMatchObject({ accessToken: 'access-two' });
      // Already saved: a second call leaves it alone.
      expect(client.keepSessionCredentials()).toBe(false);
    });

    test('revokes the running authorization on disconnect after the choice was turned off', async () => {
      const profile = createProfile();
      const postForm = jest.fn(async () => ({ status: 200, body: '' }));
      const client = profile.start({ postForm });
      await client.commitPairingSession(credentials(), tokens);
      profile.state.keeps = false;
      client.unprotectedSignIn.clear();

      await expect(client.revoke()).resolves.toMatchObject({ revokedRemotely: true });

      // The authorization that sat in a plain file is the one Home Assistant is told to end.
      expect(postForm).toHaveBeenCalledWith('https://ha.example.test/auth/revoke', {
        token: 'refresh-one',
      });
      expect(client.publicSession()).toBeNull();
    });

    test('has no session to save before a sign-in, or with a keyring', async () => {
      const profile = createProfile();
      expect(profile.start().keepSessionCredentials()).toBe(false);
      expect(fs.existsSync(profile.unprotectedPath)).toBe(false);

      profile.state.keyring = true;
      const client = profile.start();
      await client.commitPairingSession(credentials(), tokens);
      expect(client.keepSessionCredentials()).toBe(false);
      expect(fs.existsSync(profile.unprotectedPath)).toBe(false);
    });

    test('keeps this session signed in after the choice is turned off, until the widget closes', async () => {
      const profile = createProfile();
      const client = profile.start();
      await client.commitPairingSession(credentials(), tokens);
      // Turning the choice off deletes the file.
      profile.state.keeps = false;
      fs.unlinkSync(profile.unprotectedPath);

      await expect(client.refresh()).resolves.toMatchObject({ accessToken: 'access-two' });

      // The next start has nothing to restore.
      await expect(profile.start().restore()).rejects.toMatchObject({
        code: 'OAUTH_SECURE_STORAGE_UNAVAILABLE',
      });
    });

    test('says the file could not be written', () => {
      const profile = createProfile();
      const client = profile.start({
        unprotectedSignIn: {
          read: () => null,
          write: () => {
            throw new Error('disk full');
          },
          clear: () => {},
        },
      });

      expect(() => client.writeCredentials(credentials())).toThrow(
        expect.objectContaining({ code: 'OAUTH_STORE_WRITE', message: 'disk full' })
      );
    });
  });
});
