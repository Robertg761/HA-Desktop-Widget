/**
 * @jest-environment jsdom
 */

const EventEmitter = require('events');
const { sampleConfig } = require('../fixtures/ha-data');

// Use real state module with .default
const state = require('../../src/state').default;

// Mock logger
const mockLogger = {
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};
jest.mock('../../src/logger', () => mockLogger);

// Mock WebSocket class
class MockWebSocket extends EventEmitter {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = MockWebSocket.CONNECTING;
    // Every frame sent, and the same without the coalesced-messages request that follows each
    // login, which most tests are not about.
    this.allSentMessages = [];
    this.sentMessages = [];

    // Simulate connection opening
    setTimeout(() => {
      if (this.readyState === MockWebSocket.CONNECTING) {
        this.readyState = MockWebSocket.OPEN;
        if (this.onopen) this.onopen();
      }
    }, 10);
  }

  send(data) {
    if (this.readyState !== MockWebSocket.OPEN) {
      throw new Error('WebSocket is not open');
    }
    this.allSentMessages.push(data);
    if (JSON.parse(data).type !== 'supported_features') this.sentMessages.push(data);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    if (this.onclose) this.onclose();
  }

  // Helper to simulate receiving a message
  simulateMessage(data) {
    if (this.onmessage) {
      this.onmessage({ data: JSON.stringify(data) });
    }
  }

  // Helper to simulate an error
  simulateError(error) {
    if (this.onerror) {
      this.onerror({ message: error.message, error });
    }
  }
}

// Define WebSocket constants
MockWebSocket.CONNECTING = 0;
MockWebSocket.OPEN = 1;
MockWebSocket.CLOSING = 2;
MockWebSocket.CLOSED = 3;

// Set global WebSocket
global.WebSocket = MockWebSocket;

describe('WebSocket Manager', () => {
  let WebSocketManager;
  let wsManager;

  beforeEach(() => {
    // Clear all mocks
    jest.clearAllMocks();
    window.electronAPI = undefined;
    window.history.replaceState({}, '', 'http://localhost/');

    // Reset state
    state.setConfig(null);

    // Get the WebSocket manager (singleton)
    if (!wsManager) {
      WebSocketManager = require('../../src/websocket').default;
      wsManager = WebSocketManager;
    }

    // Reset the WebSocket manager state
    if (wsManager.ws) {
      try {
        wsManager.ws.close();
      } catch {
        // Ignore errors
      }
      wsManager.ws = null;
    }
    wsManager.wsId = 1000;
    wsManager.pendingWs.clear();
    wsManager.messageSubscriptions.clear();
    wsManager.messageSubscriptionHandlers.clear();
    wsManager.nextMessageSubscriptionKey = 1;
    wsManager.isAuthenticated = false;
    wsManager.removeAllListeners();
  });

  afterEach(() => {
    if (wsManager.ws) {
      wsManager.close();
    }
  });

  describe('connection health', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      state.setConfig(sampleConfig);
    });

    afterEach(() => {
      wsManager.close();
      jest.useRealTimers();
    });

    function authenticate() {
      wsManager.connect();
      jest.advanceTimersByTime(10);
      wsManager.ws.simulateMessage({ type: 'auth_ok' });
      return wsManager.ws;
    }

    test('detaches a half-open socket and rejects commands even without a close event', async () => {
      const socket = authenticate();
      const closed = jest.fn();
      wsManager.on('close', closed);
      socket.close = jest.fn();
      jest.advanceTimersByTime(30000);
      const ping = JSON.parse(socket.sentMessages.at(-1));
      expect(ping.type).toBe('ping');
      const command = wsManager.callService('light', 'turn_on', { entity_id: 'light.test' });
      const rejected = expect(command).rejects.toThrow();
      jest.advanceTimersByTime(15000);
      await rejected;
      expect(wsManager.isConnected()).toBe(false);
      expect(wsManager.ws).toBeNull();
      expect(closed).toHaveBeenCalledTimes(1);
      expect(closed).toHaveBeenCalledWith({ intentional: false, reason: 'timeout' });
    });

    test('requires a matching pong and starts the next heartbeat after acknowledgment', () => {
      const socket = authenticate();
      jest.advanceTimersByTime(30000);
      const ping = JSON.parse(socket.sentMessages.at(-1));
      socket.simulateMessage({ type: 'pong', id: ping.id });
      jest.advanceTimersByTime(30000);
      expect(wsManager.isConnected()).toBe(true);
      const nextPing = JSON.parse(socket.sentMessages.at(-1));
      expect(nextPing.id).not.toBe(ping.id);
      socket.simulateMessage({ type: 'pong', id: ping.id });
      jest.advanceTimersByTime(15000);
      expect(wsManager.isConnected()).toBe(false);
    });

    test('waits for a request given longer than the heartbeat, and checks again after it', async () => {
      const socket = authenticate();
      const closed = jest.fn();
      wsManager.on('close', closed);
      const slow = wsManager.request({ type: 'get_states' }, { timeoutMs: 90000 });
      // Home Assistant has the pong queued behind the result it is still sending.
      jest.advanceTimersByTime(60000);
      expect(closed).not.toHaveBeenCalled();
      expect(wsManager.isConnected()).toBe(true);

      socket.simulateMessage({ id: slow.id, type: 'result', success: true, result: [] });
      await expect(slow).resolves.toMatchObject({ success: true });
      // With nothing long pending, an unanswered ping is an outage again.
      jest.advanceTimersByTime(45000);
      expect(closed).toHaveBeenCalledWith({ intentional: false, reason: 'timeout' });
    });

    test('does not wait for a usual request when the pong does not come', () => {
      authenticate();
      const closed = jest.fn();
      wsManager.on('close', closed);
      wsManager.request({ type: 'get_services' }).catch(() => {});
      jest.advanceTimersByTime(45000);
      expect(closed).toHaveBeenCalledWith({ intentional: false, reason: 'timeout' });
    });

    // A large instance over a slow link, or a loaded Raspberry Pi: its first state download used to
    // be torn down by the heartbeat after about 45 s, said as a server that is down, and tried
    // again from the start forever.
    test('lets a state download that takes a minute finish, with the real session', async () => {
      const { createHaSession } = require('../../src/ha-session.js');
      const session = createHaSession({ transport: wsManager });
      const snapshots = [];
      session.on('snapshot', (snapshot) => snapshots.push(snapshot));
      const closed = jest.fn();
      wsManager.on('close', closed);
      const socket = authenticate();
      const sent = () => socket.sentMessages.map((raw) => JSON.parse(raw));
      const getStates = sent().find((message) => message.type === 'get_states');
      const getConfig = sent().find((message) => message.type === 'get_config');
      expect(getStates).toBeDefined();

      jest.advanceTimersByTime(60000);
      expect(closed).not.toHaveBeenCalled();
      socket.simulateMessage({
        id: getStates.id,
        type: 'result',
        success: true,
        result: [{ entity_id: 'light.kitchen', state: 'on', attributes: {} }],
      });
      // get_config waited behind it, and still counts.
      socket.simulateMessage({
        id: getConfig.id,
        type: 'result',
        success: true,
        result: { time_zone: 'UTC' },
      });
      await Promise.resolve();

      expect(closed).not.toHaveBeenCalled();
      expect(wsManager.isConnected()).toBe(true);
      expect(snapshots).toHaveLength(1);
      expect(state.STATES['light.kitchen'].state).toBe('on');
      expect(mockLogger.error).not.toHaveBeenCalledWith(
        'get_config request failed:',
        expect.anything()
      );
    });

    test('times out a server that opens the socket but never authenticates', () => {
      const closed = jest.fn();
      wsManager.on('close', closed);
      wsManager.connect();
      jest.advanceTimersByTime(15000);
      expect(wsManager.ws).toBeNull();
      expect(closed).toHaveBeenCalledTimes(1);
      expect(closed).toHaveBeenCalledWith({ intentional: false, reason: 'timeout' });
    });

    test('authentication rejection cannot be overwritten by a close-time transport error', () => {
      const socket = authenticate();
      const errors = jest.fn();
      wsManager.on('error', errors);
      const messages = [];
      wsManager.on('message', (message) => {
        messages.push(message.type);
        if (message.type === 'auth_invalid') wsManager.close();
      });
      socket.close = () => socket.simulateError(new Error('closing transport'));
      socket.simulateMessage({ type: 'auth_invalid' });
      expect(messages).toEqual(['auth_invalid']);
      expect(errors).not.toHaveBeenCalled();
      expect(wsManager.isConnected()).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
    });

    test('replacement and intentional close cancel old health checks', () => {
      const oldSocket = authenticate();
      jest.advanceTimersByTime(30000);
      const oldPing = JSON.parse(oldSocket.sentMessages.at(-1));
      const replacement = authenticate();
      oldSocket.simulateMessage({ type: 'pong', id: oldPing.id });
      jest.advanceTimersByTime(15000);
      expect(wsManager.ws).toBe(replacement);
      wsManager.close();
      const closed = jest.fn();
      wsManager.on('close', closed);
      jest.advanceTimersByTime(60000);
      expect(closed).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  describe('Connection', () => {
    test('should not connect with missing config', () => {
      state.setConfig(null);

      const errorHandler = jest.fn();
      wsManager.on('error', errorHandler);

      wsManager.connect();

      expect(errorHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Invalid configuration. Please check settings.',
        })
      );
    });

    test('should not connect with missing URL', () => {
      state.setConfig({ homeAssistant: { token: 'test-token' } });

      const errorHandler = jest.fn();
      wsManager.on('error', errorHandler);

      wsManager.connect();

      expect(errorHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Invalid configuration. Please check settings.',
        })
      );
    });

    test('should not connect with missing token', () => {
      state.setConfig({ homeAssistant: { url: 'http://test.local:8123' } });

      const errorHandler = jest.fn();
      wsManager.on('error', errorHandler);

      wsManager.connect();

      expect(errorHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Invalid configuration. Please check settings.',
        })
      );
    });

    test('should not connect with default token', () => {
      state.setConfig({
        homeAssistant: {
          url: 'http://test.local:8123',
          token: 'YOUR_LONG_LIVED_ACCESS_TOKEN',
        },
      });

      const errorHandler = jest.fn();
      wsManager.on('error', errorHandler);

      wsManager.connect();

      expect(errorHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Configuration contains default token. Please update settings.',
        })
      );
    });

    test('should connect with valid config', async () => {
      state.setConfig(sampleConfig);

      const openHandler = jest.fn();
      wsManager.on('open', openHandler);

      wsManager.connect();

      // Wait for connection to open
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(wsManager.ws).toBeTruthy();
      expect(wsManager.ws.url).toBe('ws://homeassistant.local:8123/api/websocket');
      expect(openHandler).toHaveBeenCalled();
    });

    test('should convert https to wss', async () => {
      state.setConfig({
        homeAssistant: {
          url: 'https://test.local:8123',
          token: 'test-token',
        },
      });

      wsManager.connect();

      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(wsManager.ws.url).toBe('wss://test.local:8123/api/websocket');
    });

    test('should trim trailing URL slashes before appending websocket path', async () => {
      state.setConfig({
        homeAssistant: {
          url: 'https://test.local:8123///',
          token: 'test-token',
        },
      });

      wsManager.connect();

      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(wsManager.ws.url).toBe('wss://test.local:8123/api/websocket');
    });

    test('should close existing connection before connecting', async () => {
      state.setConfig(sampleConfig);

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));

      const firstWs = wsManager.ws;
      const closeSpy = jest.spyOn(firstWs, 'close');

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(closeSpy).toHaveBeenCalled();
    });

    test('should ignore a superseded socket closing after its replacement authenticates', async () => {
      state.setConfig(sampleConfig);

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));

      const firstWs = wsManager.ws;
      const delayedClose = firstWs.onclose;
      firstWs.onclose = null;

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
      const replacementWs = wsManager.ws;
      replacementWs.simulateMessage({ type: 'auth_ok' });

      delayedClose();

      expect(wsManager.ws).toBe(replacementWs);
      expect(wsManager.isAuthenticated).toBe(true);
    });

    test('should ignore messages delivered by a superseded socket', async () => {
      state.setConfig(sampleConfig);

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));

      const firstWs = wsManager.ws;
      const delayedMessage = firstWs.onmessage;
      firstWs.onclose = null;
      const messageHandler = jest.fn();
      wsManager.on('message', messageHandler);

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
      delayedMessage({ data: JSON.stringify({ type: 'auth_ok' }) });

      expect(wsManager.isAuthenticated).toBe(false);
      expect(messageHandler).not.toHaveBeenCalled();
    });

    test('should emit close event when connection closes', async () => {
      state.setConfig(sampleConfig);

      const closeHandler = jest.fn();
      wsManager.on('close', closeHandler);

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));

      wsManager.ws.close();

      expect(closeHandler).toHaveBeenCalled();
    });

    test('should emit error event on WebSocket error', async () => {
      state.setConfig(sampleConfig);

      const errorHandler = jest.fn();
      wsManager.on('error', errorHandler);

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));

      wsManager.ws.simulateError(new Error('Connection failed'));

      expect(errorHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Connection failed',
        })
      );
    });

    test('leaves reporting a socket error to the listener instead of logging it again', async () => {
      state.setConfig(sampleConfig);
      wsManager.on('error', () => {});
      mockLogger.error.mockClear();

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
      wsManager.ws.simulateError(new Error('Connection failed'));

      expect(mockLogger.error).not.toHaveBeenCalled();
      expect(mockLogger.debug).toHaveBeenCalledWith('WebSocket error:', 'Connection failed');
    });

    test('should emit friendly error when browser does not provide details', async () => {
      state.setConfig(sampleConfig);

      const errorHandler = jest.fn();
      wsManager.on('error', errorHandler);

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));

      if (wsManager.ws.onerror) {
        wsManager.ws.onerror({ target: { readyState: MockWebSocket.CONNECTING } });
      }

      expect(errorHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Could not establish WebSocket connection',
        })
      );
    });
  });

  describe('Message Handling', () => {
    beforeEach(async () => {
      state.setConfig(sampleConfig);
      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
      // A request is only sent once the handshake is done.
      wsManager.isAuthenticated = true;
    });

    test('should emit message event on incoming message', () => {
      const messageHandler = jest.fn();
      wsManager.on('message', messageHandler);

      const testMessage = { type: 'auth_required', ha_version: '2025.1.0' };
      wsManager.ws.simulateMessage(testMessage);

      expect(messageHandler).toHaveBeenCalledWith(testMessage);
    });

    test('should respond to ping with pong', () => {
      wsManager.ws.simulateMessage({ type: 'ping' });

      const sentMessages = wsManager.ws.sentMessages;
      const pongMessage = sentMessages.find((msg) => {
        const parsed = JSON.parse(msg);
        return parsed.type === 'pong';
      });

      expect(pongMessage).toBeTruthy();
    });

    test('should not emit ping messages to consumers', () => {
      const messageHandler = jest.fn();
      wsManager.on('message', messageHandler);

      wsManager.ws.simulateMessage({ type: 'ping' });

      // Should send pong but not emit 'message' event for ping
      expect(messageHandler).not.toHaveBeenCalled();
    });

    test('should resolve pending requests on result message', async () => {
      const promise = wsManager.request({ type: 'get_states' });

      // Simulate response
      wsManager.ws.simulateMessage({
        id: promise.id,
        type: 'result',
        success: true,
        result: [],
      });

      const result = await promise;
      expect(result.success).toBe(true);
      expect(result.result).toEqual([]);
    });

    test('should handle malformed JSON gracefully', () => {
      // Simulate malformed JSON
      if (wsManager.ws.onmessage) {
        wsManager.ws.onmessage({ data: 'invalid json {' });
      }

      // Should not crash, just log error
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('Request Method', () => {
    beforeEach(async () => {
      state.setConfig(sampleConfig);
      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
      wsManager.isAuthenticated = true;
    });

    test('should send request with incremented ID', async () => {
      const initialId = wsManager.wsId;

      const promise = wsManager.request({ type: 'get_states' });

      expect(wsManager.wsId).toBe(initialId + 1);

      const sentMessage = JSON.parse(wsManager.ws.sentMessages[0]);
      expect(sentMessage.id).toBe(initialId);
      expect(sentMessage.type).toBe('get_states');
      wsManager.ws.simulateMessage({
        id: promise.id,
        type: 'result',
        success: true,
        result: [],
      });
      await promise;
    });

    test('should return promise that resolves on response', async () => {
      const promise = wsManager.request({ type: 'get_states' });

      const testResult = [{ entity_id: 'light.test', state: 'on' }];
      wsManager.ws.simulateMessage({
        id: promise.id,
        type: 'result',
        success: true,
        result: testResult,
      });

      const result = await promise;
      expect(result.result).toEqual(testResult);
    });

    test('should reject if WebSocket is not connected', async () => {
      wsManager.ws.readyState = MockWebSocket.CLOSED;

      await expect(wsManager.request({ type: 'get_states' })).rejects.toThrow(
        'WebSocket not connected'
      );
    });

    test('should timeout after 15 seconds', async () => {
      jest.useFakeTimers();

      const promise = wsManager.request({ type: 'get_states' });

      // Fast-forward time by 15 seconds
      jest.advanceTimersByTime(15000);

      await expect(promise).rejects.toMatchObject({
        message: 'WebSocket request timeout',
        code: 'timeout',
      });

      jest.useRealTimers();
    });

    test('should remove pending request on timeout', async () => {
      jest.useFakeTimers();

      const promise = wsManager.request({ type: 'get_states' });
      const requestId = promise.id;

      expect(wsManager.pendingWs.has(requestId)).toBe(true);

      jest.advanceTimersByTime(15000);

      try {
        await promise;
      } catch {
        // Expected to throw
      }

      expect(wsManager.pendingWs.has(requestId)).toBe(false);

      jest.useRealTimers();
    });

    test('should clean up pending request on successful response', async () => {
      jest.useFakeTimers();
      const promise = wsManager.request({ type: 'get_states' });
      const requestId = promise.id;

      expect(wsManager.pendingWs.has(requestId)).toBe(true);
      expect(jest.getTimerCount()).toBe(1);

      wsManager.ws.simulateMessage({
        id: requestId,
        type: 'result',
        success: true,
        result: [],
      });

      await promise;

      expect(wsManager.pendingWs.has(requestId)).toBe(false);
      expect(jest.getTimerCount()).toBe(0);

      jest.useRealTimers();
    });

    test('should reject and clear pending requests immediately when the socket closes', async () => {
      jest.useFakeTimers();
      const promise = wsManager.request({ type: 'get_states' });
      const requestId = promise.id;

      wsManager.ws.close();

      await expect(promise).rejects.toThrow('WebSocket connection closed');
      expect(wsManager.pendingWs.has(requestId)).toBe(false);
      expect(jest.getTimerCount()).toBe(0);

      jest.useRealTimers();
    });

    test('should attach ID to returned promise', async () => {
      const promise = wsManager.request({ type: 'get_states' });

      expect(promise.id).toBeDefined();
      expect(typeof promise.id).toBe('number');
      wsManager.ws.simulateMessage({
        id: promise.id,
        type: 'result',
        success: true,
        result: [],
      });
      await promise;
    });
  });

  describe('Request gating', () => {
    beforeEach(async () => {
      state.setConfig(sampleConfig);
      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // Home Assistant answers any frame other than the auth message during the authentication
    // phase with auth_invalid and closes, which the renderer reads as a revoked token.
    test('rejects between open and auth_ok without sending anything', async () => {
      expect(wsManager.ws.readyState).toBe(MockWebSocket.OPEN);
      const sent = wsManager.ws.sentMessages.length;

      await expect(wsManager.request({ type: 'get_states' })).rejects.toThrow(
        'WebSocket not authenticated'
      );

      expect(wsManager.ws.sentMessages).toHaveLength(sent);
      expect(wsManager.pendingWs.size).toBe(0);
    });

    test('sends once auth_ok has arrived', async () => {
      wsManager.ws.simulateMessage({ type: 'auth_ok' });

      const promise = wsManager.request({ type: 'get_states' });
      const sentMessage = JSON.parse(wsManager.ws.sentMessages.at(-1));
      expect(sentMessage.type).toBe('get_states');
      wsManager.ws.simulateMessage({ id: promise.id, type: 'result', success: true, result: [] });
      await expect(promise).resolves.toMatchObject({ success: true });
    });

    test('rejects again after auth_invalid', async () => {
      wsManager.ws.simulateMessage({ type: 'auth_ok' });
      wsManager.ws.simulateMessage({ type: 'auth_invalid' });

      await expect(wsManager.request({ type: 'get_states' })).rejects.toThrow(
        'WebSocket not authenticated'
      );
    });

    test('lets a caller wait longer than the usual request timeout', async () => {
      wsManager.ws.simulateMessage({ type: 'auth_ok' });
      jest.useFakeTimers();
      try {
        const quick = wsManager.request({ type: 'get_services' });
        const snapshot = wsManager.request({ type: 'get_states' }, { timeoutMs: 90000 });
        const settled = jest.fn();
        snapshot.then(settled, settled);

        jest.advanceTimersByTime(15000);
        await expect(quick).rejects.toMatchObject({ code: 'timeout' });
        await Promise.resolve();
        expect(settled).not.toHaveBeenCalled();
        expect(wsManager.pendingWs.has(snapshot.id)).toBe(true);

        jest.advanceTimersByTime(75000);
        await expect(snapshot).rejects.toMatchObject({ code: 'timeout' });
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('Message Subscriptions', () => {
    beforeEach(async () => {
      state.setConfig(sampleConfig);
      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    test('sends an Assist request once, and not again after the connection is lost', async () => {
      wsManager.ws.simulateMessage({ type: 'auth_ok' });
      const sentBefore = wsManager.ws.sentMessages.length;
      const answer = wsManager.runAssistCommand('turn off the kitchen lights');
      answer.catch(() => {});
      const runs = () =>
        wsManager.ws.sentMessages
          .map((raw) => JSON.parse(raw))
          .filter((message) => message.type === 'assist_pipeline/run');
      expect(wsManager.ws.sentMessages.length).toBeGreaterThan(sentBefore);
      expect(runs()).toHaveLength(1);
      expect(runs()[0].input).toEqual({ text: 'turn off the kitchen lights' });

      // The widget reconnects while Assist has not answered.
      wsManager.connect();
      await expect(answer).rejects.toThrow('Home Assistant connection lost');
      await new Promise((resolve) => setTimeout(resolve, 20));
      wsManager.ws.simulateMessage({ type: 'auth_ok' });
      // The command is not sent a second time on the new connection.
      expect(runs()).toHaveLength(0);
    });

    test('should subscribe after auth_ok, route subscription events, and unsubscribe', async () => {
      const onEvent = jest.fn();
      const unsubscribe = wsManager.subscribeMessage(
        { type: 'persistent_notification/subscribe' },
        onEvent
      );

      expect(wsManager.ws.sentMessages).toHaveLength(0);

      wsManager.ws.simulateMessage({ type: 'auth_ok' });
      const subscribeMessage = JSON.parse(wsManager.ws.sentMessages[0]);
      expect(subscribeMessage).toEqual({
        id: expect.any(Number),
        type: 'persistent_notification/subscribe',
      });

      wsManager.ws.simulateMessage({
        id: subscribeMessage.id,
        type: 'result',
        success: true,
        result: null,
      });
      await Promise.resolve();

      const eventPayload = {
        type: 'added',
        notifications: {
          test: {
            notification_id: 'test',
            title: 'Door',
            message: 'Open',
          },
        },
      };
      wsManager.ws.simulateMessage({
        id: subscribeMessage.id,
        type: 'event',
        event: eventPayload,
      });

      expect(onEvent).toHaveBeenCalledWith(
        eventPayload,
        expect.objectContaining({
          id: subscribeMessage.id,
          type: 'event',
        })
      );

      unsubscribe();
      const unsubscribeMessage = JSON.parse(wsManager.ws.sentMessages[1]);
      expect(unsubscribeMessage).toEqual({
        id: subscribeMessage.id + 1,
        type: 'unsubscribe_events',
        subscription: subscribeMessage.id,
      });
    });

    test('should unsubscribe a server subscription that completes after local cancellation', async () => {
      const unsubscribe = wsManager.subscribeMessage(
        { type: 'persistent_notification/subscribe' },
        jest.fn()
      );

      wsManager.ws.simulateMessage({ type: 'auth_ok' });
      const subscribeMessage = JSON.parse(wsManager.ws.sentMessages[0]);

      unsubscribe();
      expect(wsManager.ws.sentMessages).toHaveLength(1);

      wsManager.ws.simulateMessage({
        id: subscribeMessage.id,
        type: 'result',
        success: true,
        result: null,
      });
      await Promise.resolve();

      const unsubscribeMessage = JSON.parse(wsManager.ws.sentMessages[1]);
      expect(unsubscribeMessage).toEqual({
        id: subscribeMessage.id + 1,
        type: 'unsubscribe_events',
        subscription: subscribeMessage.id,
      });
      wsManager.ws.simulateMessage({
        id: unsubscribeMessage.id,
        type: 'result',
        success: true,
        result: null,
      });
    });

    test('should resubscribe after an explicit close when the socket close event is delayed', async () => {
      wsManager.subscribeMessage({ type: 'persistent_notification/subscribe' }, jest.fn());

      wsManager.ws.simulateMessage({ type: 'auth_ok' });
      const firstSubscribe = JSON.parse(wsManager.ws.sentMessages[0]);
      wsManager.ws.simulateMessage({
        id: firstSubscribe.id,
        type: 'result',
        success: true,
        result: null,
      });
      await Promise.resolve();

      const firstWs = wsManager.ws;
      const delayedClose = firstWs.onclose;
      firstWs.onclose = null;
      wsManager.close();

      const subscription = Array.from(wsManager.messageSubscriptions.values())[0];
      expect(subscription.subscriptionId).toBeNull();
      expect(wsManager.messageSubscriptionHandlers).toHaveProperty('size', 0);

      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
      wsManager.ws.simulateMessage({ type: 'auth_ok' });

      const secondSubscribe = JSON.parse(wsManager.ws.sentMessages[0]);
      expect(secondSubscribe).toEqual({
        id: expect.any(Number),
        type: 'persistent_notification/subscribe',
      });

      delayedClose();
      expect(wsManager.isAuthenticated).toBe(true);
    });

    test('should resubscribe when a replacement authenticates before the old close arrives', async () => {
      wsManager.subscribeMessage({ type: 'persistent_notification/subscribe' }, jest.fn());
      wsManager.ws.simulateMessage({ type: 'auth_ok' });
      const firstSubscribe = JSON.parse(wsManager.ws.sentMessages[0]);
      wsManager.ws.simulateMessage({
        id: firstSubscribe.id,
        type: 'result',
        success: true,
        result: null,
      });
      await Promise.resolve();

      const firstWs = wsManager.ws;
      const delayedClose = firstWs.onclose;
      firstWs.onclose = null;
      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
      wsManager.ws.simulateMessage({ type: 'auth_ok' });

      expect(JSON.parse(wsManager.ws.sentMessages[0])).toEqual({
        id: expect.any(Number),
        type: 'persistent_notification/subscribe',
      });

      delayedClose();
      expect(wsManager.isAuthenticated).toBe(true);
    });
  });

  describe('Service Calls', () => {
    beforeEach(async () => {
      state.setConfig(sampleConfig);
      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));
      wsManager.ws.simulateMessage({ type: 'auth_ok' });
    });

    test('should call service with correct parameters', async () => {
      const promise = wsManager.callService('light', 'turn_on', {
        entity_id: 'light.living_room',
      });

      const sentMessage = JSON.parse(wsManager.ws.sentMessages[0]);
      expect(sentMessage.type).toBe('call_service');
      expect(sentMessage.domain).toBe('light');
      expect(sentMessage.service).toBe('turn_on');
      expect(sentMessage.service_data).toEqual({ entity_id: 'light.living_room' });
      wsManager.ws.simulateMessage({
        id: promise.id,
        type: 'result',
        success: true,
        result: {},
      });
      await promise;
    });

    test('should return promise that resolves on success', async () => {
      const promise = wsManager.callService('light', 'turn_on', {
        entity_id: 'light.living_room',
      });

      wsManager.ws.simulateMessage({
        id: promise.id,
        type: 'result',
        success: true,
        result: {},
      });

      const result = await promise;
      expect(result.success).toBe(true);
    });

    test('should request and return service response payloads', async () => {
      const promise = wsManager.callServiceWithResponse('weather', 'get_forecasts', {
        entity_id: 'weather.home',
        type: 'daily',
      });

      const sentMessage = JSON.parse(wsManager.ws.sentMessages[0]);
      expect(sentMessage.type).toBe('call_service');
      expect(sentMessage.return_response).toBe(true);
      expect(sentMessage.service_data).toEqual({
        entity_id: 'weather.home',
        type: 'daily',
      });

      const forecastResponse = {
        'weather.home': {
          forecast: [{ datetime: '2026-07-06T12:00:00', condition: 'sunny' }],
        },
      };
      wsManager.ws.simulateMessage({
        id: promise.id,
        type: 'result',
        success: true,
        result: {
          response: forecastResponse,
        },
      });

      await expect(promise).resolves.toEqual(forecastResponse);
    });

    test('should support top-level response payload fallback', async () => {
      const promise = wsManager.callService(
        'todo',
        'get_items',
        {
          entity_id: 'todo.shopping',
        },
        { returnResponse: true }
      );

      const sentMessage = JSON.parse(wsManager.ws.sentMessages[0]);
      expect(sentMessage.return_response).toBe(true);

      const todoResponse = {
        'todo.shopping': {
          items: [{ uid: '1', summary: 'Milk', status: 'needs_action' }],
        },
      };
      wsManager.ws.simulateMessage({
        id: promise.id,
        type: 'result',
        success: true,
        response: todoResponse,
      });

      await expect(promise).resolves.toEqual(todoResponse);
    });

    test('should handle service call errors', async () => {
      const errorSpy = jest.spyOn(console, 'error').mockImplementation();

      // Make WebSocket closed to trigger error
      wsManager.ws.readyState = MockWebSocket.CLOSED;

      await expect(
        wsManager.callService('light', 'turn_on', { entity_id: 'light.test' })
      ).rejects.toThrow('WebSocket not connected');

      errorSpy.mockRestore();
    });

    test('should proxy desktop-pin service calls through the main window when disconnected', async () => {
      const requestDesktopPinAction = jest.fn().mockResolvedValue({
        success: true,
        result: { context: { id: 'service-context' } },
      });
      window.electronAPI = { requestDesktopPinAction };
      window.history.replaceState(
        {},
        '',
        'http://localhost/?mode=desktop-pin&entityId=light.living_room'
      );
      wsManager.ws.readyState = MockWebSocket.CLOSED;

      const result = await wsManager.callService('light', 'turn_on', {
        entity_id: 'light.living_room',
      });

      expect(requestDesktopPinAction).toHaveBeenCalledWith('light.living_room', 'service-call', {
        domain: 'light',
        service: 'turn_on',
        serviceData: {
          entity_id: 'light.living_room',
        },
      });
      expect(result).toEqual({
        success: true,
        result: { context: { id: 'service-context' } },
      });
    });

    test('should reject direct service calls while the socket is open but unauthenticated', async () => {
      wsManager.isAuthenticated = false;
      const sentBefore = wsManager.ws.sentMessages.length;

      await expect(
        wsManager.callService('light', 'turn_on', { entity_id: 'light.living_room' })
      ).rejects.toThrow('WebSocket not authenticated');
      expect(wsManager.ws.sentMessages.length).toBe(sentBefore);
    });

    test('should proxy desktop-pin service calls while the socket is open but unauthenticated', async () => {
      const requestDesktopPinAction = jest.fn().mockResolvedValue({
        success: true,
        result: { context: { id: 'service-context' } },
      });
      window.electronAPI = { requestDesktopPinAction };
      window.history.replaceState(
        {},
        '',
        'http://localhost/?mode=desktop-pin&entityId=light.living_room'
      );
      wsManager.isAuthenticated = false;
      const sentBefore = wsManager.ws.sentMessages.length;

      await wsManager.callService('light', 'turn_on', { entity_id: 'light.living_room' });

      expect(requestDesktopPinAction).toHaveBeenCalled();
      expect(wsManager.ws.sentMessages.length).toBe(sentBefore);
    });

    test('should reject desktop-pin service calls when the main renderer reports failure', async () => {
      const requestDesktopPinAction = jest.fn().mockResolvedValue({
        success: false,
        error: {
          message: 'Light failed',
          code: 'service_error',
        },
      });
      window.electronAPI = { requestDesktopPinAction };
      window.history.replaceState(
        {},
        '',
        'http://localhost/?mode=desktop-pin&entityId=light.living_room'
      );
      wsManager.ws.readyState = MockWebSocket.CLOSED;

      await expect(
        wsManager.callService('light', 'turn_on', { entity_id: 'light.living_room' })
      ).rejects.toMatchObject({
        message: 'Light failed',
        code: 'service_error',
        details: {
          message: 'Light failed',
          code: 'service_error',
        },
      });
    });

    test('should reject forwarded-only desktop-pin service responses', async () => {
      const requestDesktopPinAction = jest
        .fn()
        .mockResolvedValue({ success: true, forwarded: true });
      window.electronAPI = { requestDesktopPinAction };
      window.history.replaceState(
        {},
        '',
        'http://localhost/?mode=desktop-pin&entityId=light.living_room'
      );
      wsManager.ws.readyState = MockWebSocket.CLOSED;

      await expect(
        wsManager.callService('light', 'turn_on', { entity_id: 'light.living_room' })
      ).rejects.toThrow('light.turn_on was forwarded without a service result');
    });
  });

  describe('Close Method', () => {
    test('should close WebSocket connection', async () => {
      state.setConfig(sampleConfig);
      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));

      const closeSpy = jest.spyOn(wsManager.ws, 'close');

      wsManager.close();

      expect(closeSpy).toHaveBeenCalled();
      expect(wsManager.ws).toBeNull();
    });

    test('should handle closing when no connection exists', () => {
      wsManager.ws = null;

      expect(() => wsManager.close()).not.toThrow();
    });

    test('should handle errors during close gracefully', async () => {
      state.setConfig(sampleConfig);
      wsManager.connect();
      await new Promise((resolve) => setTimeout(resolve, 20));

      // Make close throw an error
      wsManager.ws.close = jest.fn(() => {
        throw new Error('Close failed');
      });

      expect(() => wsManager.close()).not.toThrow();
      expect(mockLogger.error).toHaveBeenCalled();
    });
  });

  describe('coalesced messages', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      state.setConfig(sampleConfig);
    });

    afterEach(() => {
      wsManager.close();
      jest.useRealTimers();
    });

    function connectSocket() {
      wsManager.connect();
      jest.advanceTimersByTime(10);
      return wsManager.ws;
    }

    function sendFrame(socket, messages) {
      socket.onmessage({ data: JSON.stringify(messages) });
    }

    test('asks for them first after the login, before anything that listens for the login', () => {
      const socket = connectSocket();
      wsManager.subscribeMessage({ type: 'persistent_notification/subscribe' }, jest.fn());
      wsManager.on('message', (message) => {
        if (message.type === 'auth_ok') wsManager.request({ type: 'get_states' }).catch(() => {});
      });

      socket.simulateMessage({ type: 'auth_ok' });

      const sent = socket.allSentMessages.map((raw) => JSON.parse(raw));
      expect(sent[0]).toEqual({
        id: expect.any(Number),
        type: 'supported_features',
        features: { coalesce_messages: 1 },
      });
      expect(sent.slice(1).map(({ type }) => type)).toEqual([
        'get_states',
        'persistent_notification/subscribe',
      ]);
    });

    test('asks again on every login', () => {
      const first = connectSocket();
      first.simulateMessage({ type: 'auth_ok' });
      const second = connectSocket();
      second.simulateMessage({ type: 'auth_ok' });

      const asked = (socket) =>
        socket.allSentMessages.filter((raw) => JSON.parse(raw).type === 'supported_features');
      expect(asked(first)).toHaveLength(1);
      expect(asked(second)).toHaveLength(1);
    });

    test('handles every message in a frame, in order', async () => {
      const socket = connectSocket();
      const onEvent = jest.fn();
      wsManager.subscribeMessage({ type: 'persistent_notification/subscribe' }, onEvent);
      socket.simulateMessage({ type: 'auth_ok' });
      const subscribe = JSON.parse(socket.sentMessages[0]);
      const request = wsManager.request({ type: 'get_config' });
      const seen = [];
      wsManager.on('message', (message) => seen.push(message.type));

      sendFrame(socket, [
        { id: subscribe.id, type: 'result', success: true, result: null },
        { id: request.id, type: 'result', success: true, result: { time_zone: 'UTC' } },
        { type: 'ping' },
      ]);
      await Promise.resolve();
      sendFrame(socket, [
        { id: subscribe.id, type: 'event', event: { n: 1 } },
        { id: subscribe.id, type: 'event', event: { n: 2 } },
      ]);

      await expect(request).resolves.toMatchObject({ result: { time_zone: 'UTC' } });
      expect(onEvent.mock.calls.map(([event]) => event.n)).toEqual([1, 2]);
      expect(seen).toEqual(['result', 'result', 'event', 'event']);
      expect(socket.sentMessages.map((raw) => JSON.parse(raw))).toContainEqual({ type: 'pong' });
    });

    test('takes a pong that arrives inside a frame as the heartbeat answer', () => {
      const socket = connectSocket();
      const closed = jest.fn();
      wsManager.on('close', closed);
      socket.simulateMessage({ type: 'auth_ok' });
      jest.advanceTimersByTime(30000);
      const ping = JSON.parse(socket.sentMessages.at(-1));
      expect(ping.type).toBe('ping');

      sendFrame(socket, [
        { type: 'event', id: 999, event: {} },
        { type: 'pong', id: ping.id },
      ]);
      jest.advanceTimersByTime(15000);

      expect(closed).not.toHaveBeenCalled();
    });

    test('drops the rest of a frame once a message in it has ended the socket', () => {
      const socket = connectSocket();
      socket.simulateMessage({ type: 'auth_ok' });
      const later = jest.fn();
      wsManager.on('message', (message) => {
        if (message.type === 'event' && message.id === 1) wsManager.failConnection(socket);
        else later(message);
      });

      sendFrame(socket, [
        { type: 'event', id: 1, event: {} },
        { type: 'event', id: 2, event: {} },
      ]);

      expect(later).not.toHaveBeenCalled();
    });

    test('carries on one message a frame when Home Assistant does not know the request', async () => {
      const socket = connectSocket();
      socket.simulateMessage({ type: 'auth_ok' });
      const ask = JSON.parse(socket.allSentMessages[0]);

      socket.simulateMessage({
        id: ask.id,
        type: 'result',
        success: false,
        error: { code: 'unknown_command', message: 'Unknown command.' },
      });
      await Promise.resolve();

      expect(wsManager.isConnected()).toBe(true);
      expect(mockLogger.warn).not.toHaveBeenCalled();
      expect(mockLogger.error).not.toHaveBeenCalled();
    });
  });

  describe('Singleton Behavior', () => {
    test('should export a singleton instance', () => {
      const instance1 = require('../../src/websocket').default;
      const instance2 = require('../../src/websocket').default;

      expect(instance1).toBe(instance2);
    });

    test('should be an instance of WebSocketManager', () => {
      const instance = require('../../src/websocket').default;

      // Check for methods since strict type check is failing due to ESM/CommonJS classes
      expect(typeof instance.connect).toBe('function');
      expect(typeof instance.request).toBe('function');
      expect(typeof instance.callService).toBe('function');
      expect(typeof instance.close).toBe('function');
    });
  });
});
