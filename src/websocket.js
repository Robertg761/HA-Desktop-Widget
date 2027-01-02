import { EventEmitter } from 'events';
import log from './logger.js';
import state from './state.js';
import { WS_REQUEST_TIMEOUT_MS, WS_INITIAL_ID } from './constants.js';
import haEndpoints from './ha-endpoints.cjs';

const {
  getAlternateHomeAssistantUrl,
  getHomeAssistantUrls,
  hasFallbackHomeAssistantUrl,
  resolveActiveHomeAssistantUrl,
} = haEndpoints;

const HEARTBEAT_INTERVAL_MS = 30000;
const CONNECTION_TIMEOUT_MS = 15000;
// Shorter connect wait on the primary endpoint when a fallback URL is configured so laptops away
// from home switch to their remote URL promptly instead of waiting 15 seconds.
const FALLBACK_PROBE_TIMEOUT_MS = 4500;

function getWebSocketErrorMessage(event) {
  const explicitMessage =
    (typeof event?.message === 'string' && event.message.trim()) ||
    (typeof event?.error?.message === 'string' && event.error.message.trim()) ||
    (typeof event?.reason === 'string' && event.reason.trim());

  if (explicitMessage) return explicitMessage;

  const readyState = event?.target?.readyState;
  if (readyState === WebSocket.CONNECTING) {
    return 'Could not establish WebSocket connection';
  }

  return 'WebSocket connection failed';
}

function getDesktopPinServiceProxyContext(serviceData = {}) {
  if (typeof window === 'undefined') return null;
  if (!window?.electronAPI?.requestDesktopPinAction) return null;

  const params = new URLSearchParams(window.location?.search || '');
  if (params.get('mode') !== 'desktop-pin') return null;

  const requestedEntityId =
    typeof serviceData?.entity_id === 'string' ? serviceData.entity_id.trim() : '';
  const fallbackEntityId = (params.get('entityId') || '').trim();
  const entityId = requestedEntityId || fallbackEntityId;

  if (!entityId) return null;
  return { entityId, api: window.electronAPI };
}

function throwForFailedServiceResponse(response, fallbackMessage) {
  if (response && response.success === false) {
    const details = response.error || {};
    const message = details.message || fallbackMessage;
    /** @type {Error & {code?: string, details?: unknown}} */
    const serviceError = new Error(message);
    if (details.code) serviceError.code = details.code;
    serviceError.details = details;
    throw serviceError;
  }

  return response;
}

class WebSocketManager extends EventEmitter {
  constructor() {
    super();
    this.ws = null;
    this.wsId = WS_INITIAL_ID;
    this.pendingWs = new Map();
    this.messageSubscriptions = new Map();
    this.messageSubscriptionHandlers = new Map();
    this.nextMessageSubscriptionKey = 1;
    this.isAuthenticated = false;
    this.healthTimer = null;
    this.heartbeatId = null;
    this.activeUrl = '';
    this.triedAlternateInCycle = false;
  }

  getActiveUrl() {
    const resolved = resolveActiveHomeAssistantUrl(state.CONFIG, this.activeUrl);
    if (resolved) return resolved;
    return String(state.CONFIG?.homeAssistant?.url || '')
      .trim()
      .replace(/\/+$/, '');
  }

  resetEndpointPreference() {
    this.activeUrl = '';
    this.triedAlternateInCycle = false;
  }

  clearHealthCheck() {
    clearTimeout(this.healthTimer);
    this.healthTimer = null;
    this.heartbeatId = null;
  }

  // A suspended machine or vanished network can leave readyState OPEN indefinitely.
  // HA's application-level ping/pong checks the server, not merely the local socket.
  scheduleHeartbeat(socket) {
    this.clearHealthCheck();
    this.healthTimer = setTimeout(() => {
      if (this.ws !== socket || !this.isAuthenticated) return;
      this.heartbeatId = this.wsId++;
      this.healthTimer = setTimeout(() => {
        // Home Assistant queues the pong behind a result it is still sending, and a frame only
        // arrives whole: a large instance's state download over a slow link can take minutes.
        // A request given longer than the heartbeat is its own check on the server.
        if (this.hasRequestOutlastingHeartbeat(socket)) {
          this.scheduleHeartbeat(socket);
          return;
        }
        this.failConnection(socket, 'timeout');
      }, CONNECTION_TIMEOUT_MS);
      try {
        socket.send(JSON.stringify({ id: this.heartbeatId, type: 'ping' }));
      } catch {
        this.failConnection(socket);
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  /**
   * Whether a request on this socket was given longer than the heartbeat allows (the first state
   * download). While one is pending, its own timeout watches the server instead.
   * @param {WebSocket} socket
   * @returns {boolean}
   */
  hasRequestOutlastingHeartbeat(socket) {
    for (const pending of this.pendingWs.values()) {
      if (pending.socket === socket && pending.outlastsHeartbeat) return true;
    }
    return false;
  }

  // Try switching to the alternate configured URL when a socket fails before authentication.
  tryFailoverEndpoint(failedUrl, wasAuthenticated) {
    if (wasAuthenticated || this.triedAlternateInCycle) {
      if (!wasAuthenticated && this.triedAlternateInCycle) {
        this.resetEndpointPreference();
      }
      return false;
    }
    const alternateUrl = getAlternateHomeAssistantUrl(state.CONFIG, failedUrl);
    if (!alternateUrl) return false;
    this.triedAlternateInCycle = true;
    this.activeUrl = alternateUrl;
    log.info(`Primary Home Assistant URL unreachable; trying fallback URL: ${alternateUrl}`);
    this.emit('endpoint-changed', alternateUrl);
    this.connect();
    return true;
  }

  // reason 'timeout' tells diagnostics the server stopped answering rather than closing.
  failConnection(socket, reason = '') {
    if (!socket || this.ws !== socket) return;
    const wasAuthenticated = this.isAuthenticated;
    const failedUrl = socket.__haUrl || this.getActiveUrl();
    this.clearHealthCheck();
    this.rejectPendingRequestsForSocket(socket, new Error('Home Assistant connection lost'));
    this.ws = null;
    this.isAuthenticated = false;
    this.resetMessageSubscriptionState();
    try {
      socket.close();
    } catch {
      // The socket is already detached; recovery must not depend on a close event.
    }
    if (this.tryFailoverEndpoint(failedUrl, wasAuthenticated)) return;
    this.emit('close', reason ? { intentional: false, reason } : { intentional: false });
  }

  clearPendingRequest(id) {
    const pending = this.pendingWs.get(id);
    if (!pending) return null;
    this.pendingWs.delete(id);
    if (pending.timeoutId != null) {
      clearTimeout(pending.timeoutId);
    }
    return pending;
  }

  rejectPendingRequestsForSocket(socket, error = new Error('WebSocket connection closed')) {
    this.pendingWs.forEach((pending, id) => {
      if (pending.socket !== socket) return;
      this.clearPendingRequest(id)?.reject(error);
    });
  }

  resetMessageSubscriptionState() {
    this.messageSubscriptionHandlers.clear();
    this.messageSubscriptions.forEach((subscription) => {
      subscription.subscriptionId = null;
      subscription.subscribeRequestId = null;
    });
  }

  connect({ preferPrimary = false } = {}) {
    this.clearHealthCheck();
    if (preferPrimary) {
      this.resetEndpointPreference();
    }
    log.debug('Attempting to connect to Home Assistant WebSocket');
    this.emit('connect-attempt');
    if (
      !state.CONFIG ||
      !state.CONFIG.homeAssistant ||
      !state.CONFIG.homeAssistant.url ||
      !state.CONFIG.homeAssistant.token
    ) {
      log.error('Invalid configuration for WebSocket');
      this.emit('status', false);
      this.emit('error', new Error('Invalid configuration. Please check settings.'));
      this.emit('showLoading', false);
      return;
    }

    if (state.CONFIG.homeAssistant.token === 'YOUR_LONG_LIVED_ACCESS_TOKEN') {
      log.error('Configuration contains default token');
      this.emit('status', false);
      this.emit(
        'error',
        new Error('Configuration contains default token. Please update settings.')
      );
      this.emit('showLoading', false);
      return;
    }

    if (this.ws) {
      // Mark existing socket as intentional close before replacing it.
      const previousWs = this.ws;
      previousWs.__intentionalClose = true;
      this.rejectPendingRequestsForSocket(previousWs, new Error('WebSocket connection replaced'));
      this.resetMessageSubscriptionState();
      try {
        previousWs.close();
      } catch (error) {
        log.warn('Failed to close superseded WebSocket connection:', error);
        if (this.ws === previousWs) {
          this.ws = null;
        }
      }
    }

    try {
      const haUrl = this.getActiveUrl();
      this.activeUrl = haUrl;
      const wsUrl = haUrl.replace(/^http/, 'ws') + '/api/websocket';
      log.debug(`Connecting to WebSocket URL: ${wsUrl}`);
      /** @type {WebSocket & {__intentionalClose?: boolean, __haUrl?: string}} */
      const ws = new WebSocket(wsUrl);
      ws.__intentionalClose = false;
      ws.__haUrl = haUrl;
      this.ws = ws;
      this.isAuthenticated = false;
      const configuredUrls = getHomeAssistantUrls(state.CONFIG);
      const connectTimeoutMs =
        hasFallbackHomeAssistantUrl(state.CONFIG) &&
        !this.triedAlternateInCycle &&
        haUrl === configuredUrls[0]
          ? FALLBACK_PROBE_TIMEOUT_MS
          : CONNECTION_TIMEOUT_MS;
      this.healthTimer = setTimeout(() => this.failConnection(ws, 'timeout'), connectTimeoutMs);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        log.debug('WebSocket connection established');
        this.emit('open');
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        this.handleMessage(event, ws);
      };

      ws.onerror = (event) => {
        if (this.ws !== ws || ws.__intentionalClose) return;
        const message = getWebSocketErrorMessage(event);
        // The renderer's error listener reports it once per outage; logging every retry here
        // doubled each one in main.log.
        log.debug('WebSocket error:', message);
        this.emit('error', new Error(message));
      };

      ws.onclose = (_event) => {
        const intentional = ws.__intentionalClose === true;
        const wasAuthenticated = this.isAuthenticated;
        const failedUrl = ws.__haUrl || this.getActiveUrl();
        this.rejectPendingRequestsForSocket(ws);
        if (this.ws !== ws) {
          log.debug('Ignoring close event from superseded WebSocket connection');
          return;
        }
        this.clearHealthCheck();
        this.ws = null;
        this.isAuthenticated = false;
        this.resetMessageSubscriptionState();
        log.debug('WebSocket connection closed');
        if (!intentional && this.tryFailoverEndpoint(failedUrl, wasAuthenticated)) return;
        this.emit('close', { intentional });
      };
    } catch (error) {
      log.error('Failed to create WebSocket connection:', error);
      this.emit('error', error);
    }
  }

  handleMessage(event, sourceSocket = this.ws) {
    if (!sourceSocket || sourceSocket !== this.ws) return;
    let parsed;
    try {
      parsed = JSON.parse(event.data);
    } catch (error) {
      log.error('Error processing WebSocket message:', error);
      return;
    }
    // With coalesced messages on (see requestCoalescedMessages), one frame can carry a list of
    // messages, sent in the order Home Assistant produced them.
    const messages = Array.isArray(parsed) ? parsed : [parsed];
    for (const msg of messages) {
      // A message earlier in the frame can end this socket (a failed snapshot, a reconnect); the
      // rest of the frame belonged to it.
      if (sourceSocket !== this.ws) return;
      this.dispatchMessage(msg, sourceSocket);
    }
  }

  dispatchMessage(msg, sourceSocket) {
    try {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'pong' && this.heartbeatId !== null && msg.id === this.heartbeatId) {
        this.scheduleHeartbeat(sourceSocket);
        return;
      }
      // Respond to HA application-level heartbeat to keep the connection alive
      if (msg.type === 'ping' && sourceSocket.readyState === WebSocket.OPEN) {
        try {
          sourceSocket.send(JSON.stringify({ type: 'pong' }));
        } catch (e) {
          log.warn('Failed to send pong to Home Assistant:', e);
        }
        return; // don't emit ping to consumers
      }
      if (msg.type === 'auth_ok') {
        this.isAuthenticated = true;
        this.triedAlternateInCycle = false;
        if (sourceSocket.__haUrl) {
          this.activeUrl = sourceSocket.__haUrl;
          this.emit('endpoint-changed', sourceSocket.__haUrl);
        }
        this.scheduleHeartbeat(sourceSocket);
        // Before anyone else hears of the login, so it is the first message after it.
        this.requestCoalescedMessages();
      } else if (msg.type === 'auth_invalid') {
        this.isAuthenticated = false;
        this.clearHealthCheck();
      }
      this.emit('message', msg);

      if (msg.type === 'result' && this.pendingWs.has(msg.id)) {
        const pending = this.pendingWs.get(msg.id);
        if (pending.socket === sourceSocket) {
          this.clearPendingRequest(msg.id)?.resolve(msg);
        }
      }
      if (msg.type === 'event' && this.messageSubscriptionHandlers.has(msg.id)) {
        const subscription = this.messageSubscriptionHandlers.get(msg.id);
        try {
          subscription.onEvent(msg.event, msg);
        } catch (callbackError) {
          log.error('Error handling WebSocket subscription event:', callbackError);
        }
      }
      if (msg.type === 'auth_ok') {
        this.resubscribeMessages();
      }
    } catch (error) {
      log.error('Error processing WebSocket message:', error);
    }
  }

  // Asks Home Assistant to send the messages it has ready together in one frame, as its own
  // frontend does. A state change storm (a scene, a restart, a busy energy dashboard) then costs
  // one frame and one parse instead of hundreds. Home Assistant documents it as the first
  // message after the login. A server too old to know it answers with an error and carries on
  // sending one message a frame, which is still understood.
  requestCoalescedMessages() {
    this.request({ type: 'supported_features', features: { coalesce_messages: 1 } })
      .then((response) => {
        if (response?.success === false) {
          log.debug('Home Assistant does not coalesce messages:', response.error || response);
        }
      })
      .catch((error) => {
        log.debug('Coalesced messages request failed:', error?.message || error);
      });
  }

  /**
   * Whether the socket is open and authenticated, i.e. whether request() can succeed.
   * Callers that fire optional requests during startup can use this to skip a request that would
   * only be rejected, instead of logging an error for a perfectly normal not-connected-yet state.
   *
   * @returns {boolean}
   */
  isConnected() {
    return !!this.ws && this.ws.readyState === WebSocket.OPEN && !!this.isAuthenticated;
  }

  /**
   * Sends a request and resolves with Home Assistant's result message.
   *
   * Rejects without sending when the socket is not open and authenticated: Home Assistant answers
   * any other frame during the authentication phase with auth_invalid and closes, which the
   * renderer reads as a revoked token. The auth message itself goes out on the socket directly.
   *
   * @param {Object} payload - The message, without its id.
   * @param {Object} [options]
   * @param {number} [options.timeoutMs] - How long to wait for the result.
   * @returns {Promise<Object> & {id: number}}
   */
  request(payload, { timeoutMs = WS_REQUEST_TIMEOUT_MS } = {}) {
    const id = this.wsId++;
    const promise = new Promise((resolve, reject) => {
      try {
        const socket = this.ws;
        if (!socket || socket.readyState !== WebSocket.OPEN) {
          return reject(new Error('WebSocket not connected'));
        }
        if (!this.isAuthenticated) {
          return reject(new Error('WebSocket not authenticated'));
        }
        const msg = { id, ...payload };
        const pending = {
          resolve,
          reject,
          socket,
          timeoutId: /** @type {ReturnType<typeof setTimeout> | null} */ (null),
          // The heartbeat waits for such a request: see scheduleHeartbeat.
          outlastsHeartbeat: timeoutMs > HEARTBEAT_INTERVAL_MS + CONNECTION_TIMEOUT_MS,
        };
        this.pendingWs.set(id, pending);
        pending.timeoutId = setTimeout(() => {
          const timedOut = this.clearPendingRequest(id);
          if (!timedOut) return;
          // Reject without emitting a global error to avoid log spam for optional calls
          /** @type {Error & {code?: string}} */
          const timeoutError = new Error('WebSocket request timeout');
          timeoutError.code = 'timeout';
          timedOut.reject(timeoutError);
        }, timeoutMs);
        try {
          socket.send(JSON.stringify(msg));
        } catch (e) {
          this.clearPendingRequest(id);
          return reject(e);
        }
      } catch (error) {
        log.error('Error making WebSocket request:', error);
        reject(error);
      }
    });
    // Attach the ID to the promise for tracking
    return Object.assign(promise, { id });
  }

  sendMessageSubscription(subscription) {
    if (!subscription?.active) return;
    if (subscription.subscriptionId || subscription.subscribeRequestId) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isAuthenticated) return;

    const requestPromise = this.request(subscription.payload);
    subscription.subscribeRequestId = requestPromise.id;
    requestPromise
      .then((response) => {
        if (subscription.subscribeRequestId !== response.id) return;
        subscription.subscribeRequestId = null;
        if (!response.success) {
          if (subscription.onResult)
            subscription.onResult({ success: false, error: response.error });
          else log.warn('WebSocket subscription request was not successful:', response);
          return;
        }

        if (!subscription.active) {
          this.sendMessageUnsubscribe(response.id);
          return;
        }

        subscription.subscriptionId = response.id;
        this.messageSubscriptionHandlers.set(response.id, subscription);
        subscription.onResult?.({ success: true });
      })
      .catch((error) => {
        if (subscription.subscribeRequestId === requestPromise.id) {
          subscription.subscribeRequestId = null;
        }
        if (!subscription.active) return;
        if (subscription.onResult) subscription.onResult({ success: false, error });
        else log.warn('WebSocket subscription request failed:', error);
      });
  }

  sendMessageUnsubscribe(subscriptionId) {
    if (!subscriptionId) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isAuthenticated) return;
    this.request({
      type: 'unsubscribe_events',
      subscription: subscriptionId,
    }).catch((error) => {
      log.warn('WebSocket unsubscribe request failed:', error);
    });
  }

  resubscribeMessages() {
    this.messageSubscriptions.forEach((subscription) => {
      if (!subscription.active) return;
      this.sendMessageSubscription(subscription);
    });
  }

  /**
   * Subscribes on this connection and again after every login, until the returned function is
   * called.
   *
   * @param {Object} payload - The subscribe message, without its id.
   * @param {Function} onEvent - Called with (event, message) for each event.
   * @param {Object} [options]
   * @param {Function | null} [options.onResult] - Called with `{success: true}` each time Home Assistant
   *   accepts the subscription, or `{success: false, error}` each time it refuses it or the request
   *   fails. Without it a failure is only logged, and the subscription waits for the next login.
   * @returns {Function} Unsubscribes.
   */
  subscribeMessage(payload, onEvent, { onResult = null } = {}) {
    if (!payload || typeof payload.type !== 'string') {
      throw new Error('WebSocket subscription payload requires a type');
    }
    if (typeof onEvent !== 'function') {
      throw new Error('WebSocket subscription requires an event handler');
    }

    const key = this.nextMessageSubscriptionKey++;
    const subscription = {
      key,
      payload: { ...payload },
      onEvent,
      onResult: typeof onResult === 'function' ? onResult : null,
      subscriptionId: null,
      subscribeRequestId: null,
      active: true,
    };
    this.messageSubscriptions.set(key, subscription);
    this.sendMessageSubscription(subscription);

    return () => {
      const current = this.messageSubscriptions.get(key);
      if (!current) return;

      current.active = false;
      this.messageSubscriptions.delete(key);

      if (current.subscriptionId) {
        this.messageSubscriptionHandlers.delete(current.subscriptionId);
        this.sendMessageUnsubscribe(current.subscriptionId);
      }
      current.subscriptionId = null;
      // Keep an in-flight subscribe request identifiable until it settles. Its
      // success handler will see active=false and immediately unsubscribe the
      // server-side subscription instead of leaking it for this socket's life.
      // Socket resets still clear the ID because their pending request is rejected.
    };
  }

  close() {
    this.clearHealthCheck();
    const closingWs = this.ws;
    if (closingWs) {
      closingWs.__intentionalClose = true;
      this.rejectPendingRequestsForSocket(closingWs);
      try {
        closingWs.close();
      } catch (error) {
        log.error('Error closing WebSocket:', error);
      }
      if (this.ws === closingWs) {
        this.ws = null;
      }
    }
    this.isAuthenticated = false;
    this.resetMessageSubscriptionState();
  }

  callService(domain, service, serviceData, options = {}) {
    try {
      const shouldReturnResponse = options?.returnResponse === true;
      const proxyContext = getDesktopPinServiceProxyContext(serviceData);
      // Use isConnected() rather than readyState alone: between onopen and
      // auth_ok the socket is OPEN but not yet authenticated, and a
      // call_service sent in that window would go out unauthenticated.
      if (!this.isConnected() && proxyContext) {
        const proxiedPromise = proxyContext.api
          .requestDesktopPinAction(proxyContext.entityId, 'service-call', {
            domain,
            service,
            serviceData: serviceData || {},
            ...(shouldReturnResponse ? { returnResponse: true } : {}),
          })
          .then((response) => {
            if (
              response &&
              response.forwarded === true &&
              response.success !== false &&
              !Object.prototype.hasOwnProperty.call(response, 'result')
            ) {
              throw new Error(`${domain}.${service} was forwarded without a service result`);
            }
            const checkedResponse = throwForFailedServiceResponse(
              response,
              `${domain}.${service} failed`
            );
            if (!shouldReturnResponse) return checkedResponse;
            return (
              checkedResponse?.result?.response ??
              checkedResponse?.response ??
              checkedResponse?.result ??
              checkedResponse
            );
          });
        return Object.assign(proxiedPromise, { id: null });
      }

      if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.isAuthenticated) {
        const rejected = Promise.reject(new Error('WebSocket not authenticated'));
        return Object.assign(rejected, { id: null });
      }

      const payload = {
        type: 'call_service',
        domain,
        service,
        service_data: serviceData,
      };
      if (shouldReturnResponse) payload.return_response = true;

      const requestPromise = this.request(payload);

      const servicePromise = requestPromise.then((response) => {
        const checkedResponse = throwForFailedServiceResponse(
          response,
          `${domain}.${service} failed`
        );
        if (!shouldReturnResponse) return checkedResponse;
        return (
          checkedResponse?.result?.response ??
          checkedResponse?.response ??
          checkedResponse?.result ??
          checkedResponse
        );
      });

      // Preserve request ID for tests and callers that correlate responses
      return Object.assign(servicePromise, { id: requestPromise.id });
    } catch (error) {
      log.error('Error calling service:', error);
      return Promise.reject(error);
    }
  }

  callServiceWithResponse(domain, service, serviceData) {
    return this.callService(domain, service, serviceData, { returnResponse: true });
  }

  /**
   * Sends a natural-language text command through Home Assistant's Assist pipeline
   * (`assist_pipeline/run`, intent stage only) and resolves with the spoken response.
   *
   * @param {string} text - User prompt to send to Home Assistant Assist.
   * @param {Object} [options]
   * @param {number} [options.timeoutMs=15000] - Maximum wait before cancelling the pipeline run.
   * @returns {Promise<{ speech: string, responseType: string, raw: Object|null }>}
   */
  runAssistCommand(text, { timeoutMs = 15000 } = {}) {
    const prompt = typeof text === 'string' ? text.trim() : '';
    if (!prompt) {
      return Promise.reject(new Error('Assist command cannot be empty'));
    }
    if (!this.isConnected()) {
      return Promise.reject(new Error('WebSocket not connected'));
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      let intentOutput = null;
      let unsubscribe = null;
      let timeoutHandle = null;
      let stopWatchingSocket = null;

      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        stopWatchingSocket?.();
        try {
          unsubscribe?.();
        } catch {
          /* Ignore cleanup failures after settlement. */
        }
        fn(value);
      };

      const boundedTimeout = Math.max(1000, Math.min(60000, Number(timeoutMs) || 15000));
      timeoutHandle = setTimeout(() => {
        finish(reject, new Error('Assist request timed out'));
      }, boundedTimeout);

      // A subscription is sent again after every login. This one is a command ("turn off the
      // lights"), so a connection lost while it waits ends it instead: sent twice, it would run
      // twice. A connection the widget closes itself emits no close, so the next attempt to
      // connect ends it too.
      const onSocketLost = () => finish(reject, new Error('Home Assistant connection lost'));
      this.once('close', onSocketLost);
      this.once('connect-attempt', onSocketLost);
      stopWatchingSocket = () => {
        this.removeListener('close', onSocketLost);
        this.removeListener('connect-attempt', onSocketLost);
      };

      unsubscribe = this.subscribeMessage(
        {
          type: 'assist_pipeline/run',
          start_stage: 'intent',
          end_stage: 'intent',
          input: { text: prompt },
        },
        (event) => {
          if (!event || typeof event !== 'object') return;
          if (event.type === 'intent-end') {
            intentOutput = event.data?.intent_output || null;
          } else if (event.type === 'error') {
            /** @type {Error & {code?: string}} */
            const err = new Error(
              event.data?.message || event.data?.code || 'Assist command failed'
            );
            err.code = event.data?.code || 'assist_error';
            finish(reject, err);
          } else if (event.type === 'run-end') {
            const speech =
              intentOutput?.response?.speech?.plain?.speech ||
              intentOutput?.response?.speech?.ssml?.speech ||
              '';
            const responseType = intentOutput?.response?.response_type || '';
            finish(resolve, {
              speech: typeof speech === 'string' ? speech.trim() : '',
              responseType,
              raw: intentOutput,
            });
          }
        },
        {
          onResult: (result) => {
            if (result && result.success === false) {
              const rawError = result.error;
              /** @type {Error & {code?: string}} */
              const err =
                rawError instanceof Error
                  ? rawError
                  : new Error(rawError?.message || rawError?.code || 'Assist is unavailable');
              if (rawError?.code && !err.code) err.code = rawError.code;
              finish(reject, err);
            }
          },
        }
      );
    });
  }
}

// Create singleton instance
const websocket = new WebSocketManager();
export default websocket;
