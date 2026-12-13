/**
 * @jest-environment jsdom
 */

const state = require('../../src/state.js').default;
const websocket = require('../../src/websocket.js').default;
const { HomeAssistantOAuthClient } = require('../../src/ha-oauth.cjs');

describe('Home Assistant endpoint failover', () => {
  const OriginalWebSocket = global.WebSocket;
  let sockets = [];

  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }

    send(data) {
      this.sent.push(data);
    }

    close() {
      this.readyState = 3;
    }
  }
  MockWebSocket.CONNECTING = 0;
  MockWebSocket.OPEN = 1;
  MockWebSocket.CLOSED = 3;

  beforeEach(() => {
    jest.useFakeTimers();
    sockets = [];
    global.WebSocket = MockWebSocket;
    websocket.removeAllListeners();
    websocket.resetEndpointPreference();
    state.setConfig({
      homeAssistant: {
        url: 'http://homeassistant.local:8123',
        fallbackUrl: 'https://remote.example.com',
        token: 'real-token',
        authMethod: 'token',
      },
    });
  });

  afterEach(() => {
    websocket.clearHealthCheck();
    if (websocket.ws) {
      websocket.ws.__intentionalClose = true;
      websocket.ws.close();
      websocket.ws = null;
    }
    websocket.removeAllListeners();
    global.WebSocket = OriginalWebSocket;
    jest.useRealTimers();
  });

  test('automatically switches to fallbackUrl when primary fails before auth', () => {
    const endpointChanges = [];
    websocket.on('endpoint-changed', (url) => endpointChanges.push(url));

    websocket.connect();
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toBe('ws://homeassistant.local:8123/api/websocket');

    // Simulate primary failing before authentication
    sockets[0].onclose({});

    expect(sockets).toHaveLength(2);
    expect(sockets[1].url).toBe('wss://remote.example.com/api/websocket');
    expect(endpointChanges).toContain('https://remote.example.com');

    // Authenticate on fallback
    sockets[1].readyState = 1;
    sockets[1].onmessage({ data: JSON.stringify({ type: 'auth_ok' }) });
    expect(websocket.getActiveUrl()).toBe('https://remote.example.com');
  });

  test('switches to fallbackUrl quickly on connect timeout when fallback is configured', () => {
    websocket.connect();
    expect(sockets[0].url).toBe('ws://homeassistant.local:8123/api/websocket');

    // Shorter probe timeout (~4.5s) triggers failover instead of waiting 15s
    jest.advanceTimersByTime(5000);
    expect(sockets).toHaveLength(2);
    expect(sockets[1].url).toBe('wss://remote.example.com/api/websocket');
  });

  test('OAuth refresh tries fallbackUrl when primary token endpoint fails with network error', async () => {
    const postForm = jest.fn(async (url) => {
      if (url.startsWith('http://homeassistant.local:8123')) {
        const error = new Error('Network unreachable');
        error.code = 'OAUTH_TOKEN_NETWORK';
        throw error;
      }
      return {
        status: 200,
        body: JSON.stringify({
          access_token: 'fresh-access-token',
          expires_in: 1800,
          token_type: 'Bearer',
        }),
      };
    });

    const client = new HomeAssistantOAuthClient({
      userDataPath: '/tmp',
      postForm,
      safeStorage: { isEncryptionAvailable: () => false },
    });

    const session = await client.refresh(
      {
        baseUrl: 'http://homeassistant.local:8123',
        clientId: 'http://127.0.0.1:41234/',
        redirectUri: 'http://127.0.0.1:41234/oauth/callback',
        refreshToken: 'saved-refresh',
      },
      { fallbackUrls: ['https://remote.example.com'] }
    );

    expect(postForm).toHaveBeenCalledTimes(2);
    expect(postForm).toHaveBeenNthCalledWith(
      1,
      'http://homeassistant.local:8123/auth/token',
      expect.any(Object)
    );
    expect(postForm).toHaveBeenNthCalledWith(
      2,
      'https://remote.example.com/auth/token',
      expect.any(Object)
    );
    expect(session.accessToken).toBe('fresh-access-token');
    expect(session.activeBaseUrl).toBe('https://remote.example.com');
  });
});
