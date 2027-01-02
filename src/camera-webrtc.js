import websocket from './websocket.js';

const WEBRTC_NEGOTIATION_TIMEOUT_MS = 10000;
const WEBRTC_UNSUPPORTED_ERROR_CODES = new Set([
  'unknown_command',
  'not_supported',
  'webrtc_not_supported',
  'no_webrtc_provider',
  'camera_not_supported',
  'unsupported',
]);
const WEBRTC_UNSUPPORTED_MESSAGE_RE =
  /does not support webrtc|webrtc.*not supported|no webrtc provider|webrtc is not supported/i;

// Learned per session: cameras (or servers) that report WebRTC unsupported are remembered so
// subsequent opens skip straight to HLS, mirroring cameraMjpegUnusableEntities.
const webrtcUnsupportedEntities = new Set();
let webrtcServerUnsupported = false;

/**
 * Whether this runtime and WebSocket transport have the primitives needed for WebRTC streaming.
 *
 * @param {Partial<Pick<typeof websocket, 'request' | 'subscribeMessage'>>} [ws=websocket]
 * @returns {boolean}
 */
function isWebRtcSupported(ws = websocket) {
  return (
    typeof globalThis.RTCPeerConnection === 'function' &&
    typeof ws?.request === 'function' &&
    typeof ws?.subscribeMessage === 'function'
  );
}

/**
 * Whether WebRTC has already been ruled out for this entity (or the whole Home Assistant server)
 * during the current session.
 *
 * @param {string} entityId
 * @returns {boolean}
 */
function isWebRtcUnsupported(entityId) {
  return webrtcServerUnsupported || (!!entityId && webrtcUnsupportedEntities.has(entityId));
}

/**
 * Whether a live camera attempt should try WebRTC before falling back to HLS.
 *
 * @param {string} entityId
 * @param {Partial<Pick<typeof websocket, 'request' | 'subscribeMessage'>>} [ws=websocket]
 * @returns {boolean}
 */
function canTryWebRtc(entityId, ws = websocket) {
  return !!entityId && isWebRtcSupported(ws) && !isWebRtcUnsupported(entityId);
}

/**
 * Remembers that WebRTC is unavailable for an entity or the entire Home Assistant server.
 *
 * @param {string} entityId
 * @param {Object} [options]
 * @param {boolean} [options.serverWide=false]
 */
function markWebRtcUnsupported(entityId, { serverWide = false } = {}) {
  if (serverWide) webrtcServerUnsupported = true;
  if (entityId) webrtcUnsupportedEntities.add(entityId);
}

/**
 * Clears cached WebRTC capability rejections — either for one camera (explicit Reconnect) or all
 * cameras (on WebSocket reconnect / teardown).
 *
 * @param {string} [entityId]
 */
function clearWebRtcUnsupported(entityId) {
  if (entityId) {
    webrtcUnsupportedEntities.delete(entityId);
    webrtcServerUnsupported = false;
    return;
  }
  webrtcUnsupportedEntities.clear();
  webrtcServerUnsupported = false;
}

/**
 * Classifies a Home Assistant WebRTC error payload into a normalized code, message, and whether
 * it indicates that WebRTC is unsupported rather than a transient streaming error.
 *
 * @param {*} error
 * @returns {{ code: string, message: string, unsupported: boolean, serverWide: boolean }}
 */
function classifyWebRtcError(error) {
  const code = String(error?.code || '')
    .trim()
    .toLowerCase();
  const message = String(error?.message || (typeof error === 'string' ? error : '')).trim();
  const serverWide = code === 'unknown_command';
  const unsupported =
    serverWide ||
    WEBRTC_UNSUPPORTED_ERROR_CODES.has(code) ||
    WEBRTC_UNSUPPORTED_MESSAGE_RE.test(message);
  return { code, message, unsupported, serverWide };
}

/**
 * Fetches Home Assistant's WebRTC client configuration (ICE servers and optional data channel).
 * Tolerates `unknown_command` or missing ICE config by falling back to an empty `iceServers` list
 * so negotiation can still proceed (or report unsupported cleanly on `camera/webrtc/offer`).
 *
 * @param {string} entityId
 * @param {Object} [options]
 * @param {Object} [options.ws=websocket]
 * @returns {Promise<{ configuration: Object, dataChannel: string|null, unsupported: boolean, error?: * }>}
 */
async function getWebRtcClientConfig(entityId, { ws = websocket } = {}) {
  const defaultResult = {
    configuration: { iceServers: [] },
    dataChannel: null,
    unsupported: false,
  };
  if (!entityId || typeof ws?.request !== 'function') return defaultResult;

  try {
    const res = await ws.request({
      type: 'camera/webrtc/get_client_config',
      entity_id: entityId,
    });
    if (res && res.success) {
      const rawConfig = res.result?.configuration || res.result || {};
      const iceServers = Array.isArray(rawConfig.iceServers) ? rawConfig.iceServers : [];
      const configuration = {
        ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}),
        iceServers,
      };
      const dataChannel =
        typeof res.result?.dataChannel === 'string' && res.result.dataChannel
          ? res.result.dataChannel
          : null;
      return { configuration, dataChannel, unsupported: false };
    }
    if (res && res.success === false) {
      const info = classifyWebRtcError(res.error);
      if (info.unsupported && !info.serverWide) {
        markWebRtcUnsupported(entityId, { serverWide: false });
        return { ...defaultResult, unsupported: true, error: res.error };
      }
      return defaultResult;
    }
  } catch (error) {
    const info = classifyWebRtcError(error);
    if (info.unsupported && !info.serverWide) {
      markWebRtcUnsupported(entityId, { serverWide: false });
      return { ...defaultResult, unsupported: true, error };
    }
  }
  return defaultResult;
}

function createMinimalMediaStream() {
  const tracks = [];
  return {
    addTrack(track) {
      if (track && !tracks.includes(track)) tracks.push(track);
    },
    getTracks() {
      return tracks.slice();
    },
    getAudioTracks() {
      return tracks.filter((track) => track?.kind === 'audio');
    },
    getVideoTracks() {
      return tracks.filter((track) => track?.kind === 'video');
    },
  };
}

function serializeIceCandidate(candidate) {
  if (!candidate) return null;
  const serialized = typeof candidate.toJSON === 'function' ? candidate.toJSON() : candidate;
  if (!serialized || typeof serialized !== 'object') return null;
  // Empty string marks end-of-candidates; Home Assistant expects actual ICE candidates here.
  if (serialized.candidate === '') return null;
  return serialized;
}

/**
 * Starts a Home Assistant native WebRTC camera session (`camera/webrtc/get_client_config`,
 * `camera/webrtc/offer`, and `camera/webrtc/candidate` trickle ICE).
 *
 * Returns a synchronous session handle so callers can cleanly tear down even while initial
 * negotiation is still in flight.
 *
 * @param {string} entityId
 * @param {Object} [options]
 * @param {Object} [options.ws=websocket]
 * @param {number} [options.timeoutMs=WEBRTC_NEGOTIATION_TIMEOUT_MS]
 * @param {Function} [options.onStream] - Called with `(mediaStream, session)` when remote media arrives.
 * @param {Function} [options.onAudioTrack] - Called with `(hasAudio, session)` when audio availability updates.
 * @param {Function} [options.onError] - Called at most once with `({ reason, unsupported, error })` on failure.
 * @returns {{
 *   entityId: string,
 *   getStream: () => MediaStream|null,
 *   hasAudioTrack: () => boolean,
 *   isClosed: () => boolean,
 *   markReady: () => void,
 *   stop: () => void,
 * }}
 */
function startWebRtcSession(
  entityId,
  {
    ws = websocket,
    timeoutMs = WEBRTC_NEGOTIATION_TIMEOUT_MS,
    onStream,
    onAudioTrack,
    onError,
  } = {}
) {
  let closed = false;
  let ready = false;
  let pc = null;
  let unsubscribe = null;
  let sessionId = null;
  let remoteDescriptionSet = false;
  let remoteStream = null;
  let streamNotified = false;
  let negotiationTimer = null;
  const pendingLocalCandidates = [];
  const pendingRemoteCandidates = [];
  const remoteTracks = new Set();

  const clearNegotiationTimer = () => {
    if (!negotiationTimer) return;
    clearTimeout(negotiationTimer);
    negotiationTimer = null;
  };

  const hasAudioTrack = () => {
    if (remoteStream && typeof remoteStream.getAudioTracks === 'function') {
      if (remoteStream.getAudioTracks().some((track) => track?.readyState !== 'ended')) {
        return true;
      }
    }
    for (const track of remoteTracks) {
      if (track?.kind === 'audio' && track?.readyState !== 'ended') return true;
    }
    return false;
  };

  const detachSocketCloseListener = () => {
    if (!handleSocketClose) return;
    if (typeof ws?.removeListener === 'function') {
      ws.removeListener('close', handleSocketClose);
    } else if (typeof ws?.off === 'function') {
      ws.off('close', handleSocketClose);
    }
  };

  const stop = () => {
    if (closed) return;
    closed = true;
    clearNegotiationTimer();
    detachSocketCloseListener();

    pendingLocalCandidates.length = 0;
    pendingRemoteCandidates.length = 0;

    if (unsubscribe) {
      const unsub = unsubscribe;
      unsubscribe = null;
      try {
        unsub();
      } catch (error) {
        console.warn(`Failed to unsubscribe WebRTC offer (${entityId}):`, error?.message || error);
      }
    }

    const tracksToStop = new Set(remoteTracks);
    if (remoteStream && typeof remoteStream.getTracks === 'function') {
      remoteStream.getTracks().forEach((track) => {
        if (track) tracksToStop.add(track);
      });
    }
    remoteTracks.clear();
    remoteStream = null;
    tracksToStop.forEach((track) => {
      try {
        track?.stop?.();
      } catch {
        // Best-effort track teardown.
      }
    });

    if (pc) {
      const peerConnection = pc;
      pc = null;
      peerConnection.onicecandidate = null;
      peerConnection.ontrack = null;
      peerConnection.onconnectionstatechange = null;
      peerConnection.oniceconnectionstatechange = null;
      try {
        peerConnection.close();
      } catch (error) {
        console.warn(`Failed to close RTCPeerConnection (${entityId}):`, error?.message || error);
      }
    }
  };

  const fail = (reason, details = {}) => {
    if (closed) return;
    stop();
    onError?.({ reason, unsupported: Boolean(details.unsupported), error: details.error });
  };

  const markReady = () => {
    if (closed) return;
    ready = true;
    clearNegotiationTimer();
  };

  // A WebSocket subscription created via subscribeMessage() is replayed on reconnect; a one-time
  // SDP offer bound to this RTCPeerConnection must never be replayed on a later login.
  const handleSocketClose = () => {
    if (closed) return;
    if (!ready) {
      fail('webrtc-ws-closed');
      return;
    }
    if (unsubscribe) {
      const unsub = unsubscribe;
      unsubscribe = null;
      try {
        unsub();
      } catch {
        // Socket is already closing; removing the local subscription entry is best-effort.
      }
    }
  };

  const sendLocalCandidate = (candidate) => {
    if (closed || !sessionId || !candidate) return;
    Promise.resolve(
      ws.request({
        type: 'camera/webrtc/candidate',
        entity_id: entityId,
        session_id: sessionId,
        candidate,
      })
    ).catch((error) => {
      if (!closed) {
        console.warn(`Camera WebRTC candidate failed (${entityId}):`, error?.message || error);
      }
    });
  };

  const flushLocalCandidates = () => {
    if (closed || !sessionId || !pendingLocalCandidates.length) return;
    const queued = pendingLocalCandidates.splice(0);
    queued.forEach((candidate) => sendLocalCandidate(candidate));
  };

  const addRemoteCandidate = async (candidate) => {
    if (closed || !pc || !candidate) return;
    try {
      await pc.addIceCandidate(candidate);
    } catch (error) {
      if (!closed) {
        console.warn(
          `Camera WebRTC addIceCandidate failed (${entityId}):`,
          error?.message || error
        );
      }
    }
  };

  const flushRemoteCandidates = async () => {
    if (closed || !remoteDescriptionSet || !pendingRemoteCandidates.length) return;
    const queued = pendingRemoteCandidates.splice(0);
    for (const candidate of queued) {
      if (closed) return;
      await addRemoteCandidate(candidate);
    }
  };

  const handleSignalingEvent = async (event) => {
    if (closed || !event || typeof event !== 'object') return;

    if (event.type === 'session') {
      if (event.session_id) {
        sessionId = event.session_id;
        flushLocalCandidates();
      }
      return;
    }

    if (event.type === 'answer') {
      if (!event.answer || !pc) {
        fail('webrtc-empty-answer');
        return;
      }
      try {
        await pc.setRemoteDescription({ type: 'answer', sdp: event.answer });
        if (closed) return;
        remoteDescriptionSet = true;
        await flushRemoteCandidates();
      } catch (error) {
        fail('webrtc-answer-failed', { error });
      }
      return;
    }

    if (event.type === 'candidate') {
      if (!event.candidate) return;
      if (remoteDescriptionSet) {
        await addRemoteCandidate(event.candidate);
      } else {
        pendingRemoteCandidates.push(event.candidate);
      }
      return;
    }

    if (event.type === 'error') {
      const info = classifyWebRtcError(event);
      if (info.unsupported) {
        markWebRtcUnsupported(entityId, { serverWide: info.serverWide });
      }
      fail(info.code ? `webrtc-error-${info.code}` : 'webrtc-error', {
        unsupported: info.unsupported,
        error: event,
      });
    }
  };

  const session = {
    entityId,
    getStream: () => remoteStream,
    hasAudioTrack,
    isClosed: () => closed,
    markReady,
    stop,
  };

  const run = async () => {
    if (!isWebRtcSupported(ws)) {
      fail('webrtc-not-supported');
      return;
    }

    if (typeof ws?.on === 'function') {
      ws.on('close', handleSocketClose);
    }

    const boundedTimeout = Math.max(1000, Number(timeoutMs) || WEBRTC_NEGOTIATION_TIMEOUT_MS);
    negotiationTimer = setTimeout(() => {
      negotiationTimer = null;
      fail('webrtc-timeout');
    }, boundedTimeout);

    try {
      const clientConfig = await getWebRtcClientConfig(entityId, { ws });
      if (closed) return;
      if (clientConfig.unsupported) {
        fail('webrtc-unsupported', { unsupported: true, error: clientConfig.error });
        return;
      }

      const PeerConnection = globalThis.RTCPeerConnection;
      pc = new PeerConnection(clientConfig.configuration);

      pc.onicecandidate = (event) => {
        if (closed || !event?.candidate) return;
        const candidateInit = serializeIceCandidate(event.candidate);
        if (!candidateInit) return;
        if (sessionId) {
          sendLocalCandidate(candidateInit);
        } else {
          pendingLocalCandidates.push(candidateInit);
        }
      };

      pc.ontrack = (event) => {
        if (closed) return;
        const incomingTrack = event?.track || null;
        if (incomingTrack) remoteTracks.add(incomingTrack);

        const eventStream = event?.streams?.[0] || null;
        if (eventStream) {
          if (!remoteStream) {
            remoteStream = eventStream;
          } else if (
            incomingTrack &&
            eventStream !== remoteStream &&
            typeof remoteStream.addTrack === 'function'
          ) {
            try {
              remoteStream.addTrack(incomingTrack);
            } catch {
              // Track may already belong to the active stream.
            }
          }
        } else {
          if (!remoteStream) {
            remoteStream =
              typeof globalThis.MediaStream === 'function'
                ? new globalThis.MediaStream()
                : createMinimalMediaStream();
          }
          if (incomingTrack && typeof remoteStream.addTrack === 'function') {
            remoteStream.addTrack(incomingTrack);
          }
        }

        if (remoteStream && !streamNotified) {
          streamNotified = true;
          onStream?.(remoteStream, session);
        }
        if (incomingTrack?.kind === 'audio' || hasAudioTrack()) {
          onAudioTrack?.(hasAudioTrack(), session);
        }
      };

      pc.onconnectionstatechange = () => {
        if (closed || !pc) return;
        if (pc.connectionState === 'connected') {
          markReady();
          return;
        }
        if (pc.connectionState === 'failed') {
          fail('webrtc-connection-failed');
          return;
        }
        if (pc.connectionState === 'closed') {
          fail('webrtc-connection-closed');
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (closed || !pc) return;
        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          markReady();
          return;
        }
        if (pc.iceConnectionState === 'failed') {
          fail('webrtc-ice-failed');
        }
      };

      if (typeof pc.addTransceiver === 'function') {
        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.addTransceiver('audio', { direction: 'recvonly' });
      }
      if (clientConfig.dataChannel && typeof pc.createDataChannel === 'function') {
        pc.createDataChannel(clientConfig.dataChannel);
      }

      const offer = await pc.createOffer();
      if (closed) return;
      await pc.setLocalDescription(offer);
      if (closed) return;

      const offerSdp = pc.localDescription?.sdp || offer?.sdp;
      if (!offerSdp) {
        fail('webrtc-empty-offer');
        return;
      }

      unsubscribe = ws.subscribeMessage(
        {
          type: 'camera/webrtc/offer',
          entity_id: entityId,
          offer: offerSdp,
        },
        (event) => {
          void handleSignalingEvent(event);
        },
        {
          onResult: (result) => {
            if (closed) return;
            if (result && result.success === false) {
              const info = classifyWebRtcError(result.error);
              if (info.unsupported) {
                markWebRtcUnsupported(entityId, { serverWide: info.serverWide });
              }
              fail(info.code ? `webrtc-offer-${info.code}` : 'webrtc-offer-failed', {
                unsupported: info.unsupported,
                error: result.error,
              });
            }
          },
        }
      );
    } catch (error) {
      fail('webrtc-setup-failed', { error });
    }
  };

  void run();
  return session;
}

export {
  WEBRTC_NEGOTIATION_TIMEOUT_MS,
  canTryWebRtc,
  classifyWebRtcError,
  clearWebRtcUnsupported,
  getWebRtcClientConfig,
  isWebRtcSupported,
  isWebRtcUnsupported,
  markWebRtcUnsupported,
  startWebRtcSession,
};
