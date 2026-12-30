/**
 * @jest-environment jsdom
 */

const { EventEmitter } = require('events');
const {
  createMockElectronAPI,
  resetMockElectronAPI,
  getMockConfig,
} = require('../mocks/electron.js');
const { sampleStates } = require('../fixtures/ha-data.js');

// Mock HLS.js
const mockHlsInstance = {
  loadSource: jest.fn(),
  attachMedia: jest.fn(),
  on: jest.fn(),
  destroy: jest.fn(),
};
let mockHlsEventHandlers = {};

const mockHls = jest.fn(() => mockHlsInstance);
mockHls.isSupported = jest.fn(() => true);
mockHls.Events = {
  ERROR: 'hlsError',
  MANIFEST_PARSED: 'manifestParsed',
};

jest.mock('hls.js', () => mockHls, { virtual: true });

jest.mock('../../src/dialogs.js', () => ({
  ...jest.requireActual('../../src/dialogs.js'),
  showToast: jest.fn(),
}));

jest.mock('../../src/utils.js', () => ({
  escapeHtml: jest.fn((str) => {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }),
  escapeHtmlAttribute: jest.fn((str) => {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }),
  getEntityDisplayName: jest.fn((entity) => {
    if (!entity) return 'Unknown Entity';
    return entity.attributes?.friendly_name || entity.entity_id;
  }),
  getLocalizedStateName: jest.fn((value) =>
    jest.requireActual('../../src/format.js').formatStateName(value)
  ),
}));

// EventEmitter-backed WebSocket mock supporting request, callService, subscribeMessage, and events.
const mockWsEmitter = new EventEmitter();
const mockWebSocketRequest = jest.fn();
const mockWebSocketCallService = jest.fn();
const mockWebSocketSubscribeMessage = jest.fn();
const mockWebSocket = {
  request: mockWebSocketRequest,
  callService: mockWebSocketCallService,
  subscribeMessage: mockWebSocketSubscribeMessage,
  on: (...args) => mockWsEmitter.on(...args),
  off: (...args) => mockWsEmitter.off(...args),
  removeListener: (...args) => mockWsEmitter.removeListener(...args),
  emit: (...args) => mockWsEmitter.emit(...args),
};

jest.mock('../../src/websocket.js', () => ({
  __esModule: true,
  default: mockWebSocket,
}));

const mockState = {
  CONFIG: null,
  STATES: {},
  ACTIVE_HLS: new Map(),
};

jest.mock('../../src/state.js', () => ({
  __esModule: true,
  default: {
    get CONFIG() {
      return mockState.CONFIG;
    },
    get STATES() {
      return mockState.STATES;
    },
    get ACTIVE_HLS() {
      return mockState.ACTIVE_HLS;
    },
  },
}));

const mockConsoleWarn = jest.spyOn(console, 'warn').mockImplementation();
const mockConsoleError = jest.spyOn(console, 'error').mockImplementation();

function createMockTrack(kind = 'video') {
  const track = {
    kind,
    id: `${kind}-track-${Math.random().toString(36).slice(2, 7)}`,
    readyState: 'live',
    stop: jest.fn(() => {
      track.readyState = 'ended';
    }),
  };
  return track;
}

function createMockMediaStream(initialTracks = []) {
  const tracks = initialTracks.slice();
  return {
    id: `stream-${Math.random().toString(36).slice(2, 7)}`,
    addTrack: jest.fn((track) => {
      if (track && !tracks.includes(track)) tracks.push(track);
    }),
    getTracks: jest.fn(() => tracks.slice()),
    getAudioTracks: jest.fn(() => tracks.filter((t) => t.kind === 'audio')),
    getVideoTracks: jest.fn(() => tracks.filter((t) => t.kind === 'video')),
  };
}

let createdPeerConnections = [];

class MockRTCPeerConnection {
  constructor(config) {
    this.config = config;
    this.connectionState = 'new';
    this.iceConnectionState = 'new';
    this.localDescription = null;
    this.remoteDescription = null;
    this.onicecandidate = null;
    this.ontrack = null;
    this.onconnectionstatechange = null;
    this.oniceconnectionstatechange = null;
    this.addTransceiver = jest.fn();
    this.createDataChannel = jest.fn();
    this.createOffer = jest.fn(async () => ({
      type: 'offer',
      sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n',
    }));
    this.setLocalDescription = jest.fn(async (desc) => {
      this.localDescription = desc;
    });
    this.setRemoteDescription = jest.fn(async (desc) => {
      this.remoteDescription = desc;
    });
    this.addIceCandidate = jest.fn(async () => {});
    this.close = jest.fn(() => {
      this.connectionState = 'closed';
      this.iceConnectionState = 'closed';
    });
    createdPeerConnections.push(this);
  }
}

let activeSubscriptions = [];

function setupDefaultOfferSubscription() {
  mockWebSocketSubscribeMessage.mockImplementation((payload, onEvent, options = {}) => {
    const entry = {
      payload,
      onEvent,
      onResult: options.onResult,
      unsubscribed: false,
      unsubscribe: jest.fn(() => {
        entry.unsubscribed = true;
      }),
    };
    activeSubscriptions.push(entry);
    return entry.unsubscribe;
  });
}

async function flushMicrotasks(turns = 12) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

describe('Camera WebRTC Streaming', () => {
  const webrtc = require('../../src/camera-webrtc.js');
  const camera = require('../../src/camera.js');

  let mediaPlaySpy;
  let mediaPauseSpy;
  let visibilityState;
  let intersectionCallback = null;

  beforeAll(() => {
    window.electronAPI = createMockElectronAPI();
    mediaPlaySpy = jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    mediaPauseSpy = jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    globalThis.IntersectionObserver = class {
      constructor(callback) {
        intersectionCallback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-07-17T12:00:00.000Z'));
    jest.clearAllMocks();
    resetMockElectronAPI();
    createdPeerConnections = [];
    activeSubscriptions = [];
    globalThis.RTCPeerConnection = MockRTCPeerConnection;
    globalThis.MediaStream = jest.fn(() => createMockMediaStream());

    camera.disposeAllCameraPreviews();
    webrtc.clearWebRtcUnsupported();
    document.body.innerHTML = '';

    visibilityState = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibilityState,
    });

    mockState.CONFIG = getMockConfig();
    mockState.STATES = {
      'camera.front_door': { ...sampleStates['camera.front_door'] },
      'camera.backyard': {
        ...sampleStates['camera.front_door'],
        entity_id: 'camera.backyard',
        attributes: {
          ...sampleStates['camera.front_door'].attributes,
          friendly_name: 'Backyard Camera',
        },
      },
    };
    mockState.ACTIVE_HLS.clear();

    mockHlsEventHandlers = {};
    mockHlsInstance.on.mockImplementation((event, handler) => {
      mockHlsEventHandlers[event] = handler;
    });
    mockHls.isSupported = jest.fn(() => true);
    mockHls.Events = {
      ERROR: 'hlsError',
      MANIFEST_PARSED: 'manifestParsed',
    };

    mockWebSocketCallService.mockReset();
    mockWebSocketCallService.mockResolvedValue({ success: true });
    mockWebSocketRequest.mockReset();
    mockWebSocketRequest.mockImplementation(async (payload) => {
      if (payload.type === 'camera/webrtc/get_client_config') {
        return {
          success: true,
          result: {
            configuration: {
              iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
            },
          },
        };
      }
      if (payload.type === 'camera/webrtc/candidate') {
        return { success: true };
      }
      if (payload.type === 'camera/stream') {
        return {
          success: true,
          result: { url: '/api/hls/master_playlist.m3u8' },
        };
      }
      return { success: true };
    });
    setupDefaultOfferSubscription();
  });

  afterEach(() => {
    camera.disposeAllCameraPreviews();
    webrtc.clearWebRtcUnsupported();
    delete globalThis.RTCPeerConnection;
    delete globalThis.MediaStream;
    jest.useRealTimers();
  });

  afterAll(() => {
    mediaPlaySpy.mockRestore();
    mediaPauseSpy.mockRestore();
    mockConsoleWarn.mockRestore();
    mockConsoleError.mockRestore();
  });

  describe('src/camera-webrtc.js protocol', () => {
    it('completes full offer/session/answer/ICE-candidate negotiation and buffers early candidates', async () => {
      const onStream = jest.fn();
      const onAudioTrack = jest.fn();
      const onError = jest.fn();

      const session = webrtc.startWebRtcSession('camera.front_door', {
        onStream,
        onAudioTrack,
        onError,
      });

      await flushMicrotasks();

      expect(mockWebSocketRequest).toHaveBeenCalledWith({
        type: 'camera/webrtc/get_client_config',
        entity_id: 'camera.front_door',
      });
      expect(createdPeerConnections).toHaveLength(1);
      const pc = createdPeerConnections[0];
      expect(pc.config).toEqual({
        iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
      });
      expect(pc.addTransceiver).toHaveBeenCalledWith('video', { direction: 'recvonly' });
      expect(pc.addTransceiver).toHaveBeenCalledWith('audio', { direction: 'recvonly' });
      expect(pc.createOffer).toHaveBeenCalledTimes(1);
      expect(pc.setLocalDescription).toHaveBeenCalledTimes(1);

      expect(activeSubscriptions).toHaveLength(1);
      const sub = activeSubscriptions[0];
      expect(sub.payload).toEqual({
        type: 'camera/webrtc/offer',
        entity_id: 'camera.front_door',
        offer: pc.localDescription.sdp,
      });

      // Local candidate gathered BEFORE session_id arrives must be queued, not sent yet.
      pc.onicecandidate({
        candidate: {
          toJSON: () => ({ candidate: 'candidate:early-1', sdpMid: '0', sdpMLineIndex: 0 }),
        },
      });
      // End-of-candidates empty string is ignored.
      pc.onicecandidate({ candidate: { candidate: '', sdpMid: '0', sdpMLineIndex: 0 } });
      expect(mockWebSocketRequest).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'camera/webrtc/candidate' })
      );

      // Remote candidate arriving BEFORE answer must be queued until setRemoteDescription resolves.
      sub.onEvent({
        type: 'candidate',
        candidate: { candidate: 'candidate:remote-early', sdpMid: '0', sdpMLineIndex: 0 },
      });
      await flushMicrotasks();
      expect(pc.addIceCandidate).not.toHaveBeenCalled();

      // Session arrives -> queued local candidate flushes immediately.
      sub.onEvent({ type: 'session', session_id: 'sess-42' });
      await flushMicrotasks();
      expect(mockWebSocketRequest).toHaveBeenCalledWith({
        type: 'camera/webrtc/candidate',
        entity_id: 'camera.front_door',
        session_id: 'sess-42',
        candidate: { candidate: 'candidate:early-1', sdpMid: '0', sdpMLineIndex: 0 },
      });

      // Subsequent local candidate trickles immediately.
      pc.onicecandidate({
        candidate: { candidate: 'candidate:later-2', sdpMid: '0', sdpMLineIndex: 0 },
      });
      expect(mockWebSocketRequest).toHaveBeenCalledWith({
        type: 'camera/webrtc/candidate',
        entity_id: 'camera.front_door',
        session_id: 'sess-42',
        candidate: { candidate: 'candidate:later-2', sdpMid: '0', sdpMLineIndex: 0 },
      });

      // Answer arrives -> remote description applied and queued remote candidate added.
      sub.onEvent({ type: 'answer', answer: 'v=0\r\ns=answer\r\n' });
      await flushMicrotasks();
      expect(pc.setRemoteDescription).toHaveBeenCalledWith({
        type: 'answer',
        sdp: 'v=0\r\ns=answer\r\n',
      });
      expect(pc.addIceCandidate).toHaveBeenCalledWith({
        candidate: 'candidate:remote-early',
        sdpMid: '0',
        sdpMLineIndex: 0,
      });

      // Later remote candidate applies immediately.
      sub.onEvent({
        type: 'candidate',
        candidate: { candidate: 'candidate:remote-late', sdpMid: '0', sdpMLineIndex: 0 },
      });
      await flushMicrotasks();
      expect(pc.addIceCandidate).toHaveBeenCalledWith({
        candidate: 'candidate:remote-late',
        sdpMid: '0',
        sdpMLineIndex: 0,
      });

      // Remote video + audio tracks arrive.
      const videoTrack = createMockTrack('video');
      const audioTrack = createMockTrack('audio');
      const stream = createMockMediaStream([videoTrack]);
      pc.ontrack({ track: videoTrack, streams: [stream] });
      expect(onStream).toHaveBeenCalledWith(stream, session);
      expect(session.hasAudioTrack()).toBe(false);

      stream.addTrack(audioTrack);
      pc.ontrack({ track: audioTrack, streams: [stream] });
      expect(session.hasAudioTrack()).toBe(true);
      expect(onAudioTrack).toHaveBeenCalledWith(true, session);

      // Connection reaches connected state -> negotiation timeout does not fire.
      pc.connectionState = 'connected';
      pc.onconnectionstatechange();
      jest.advanceTimersByTime(20000);
      expect(onError).not.toHaveBeenCalled();

      // Clean teardown stops tracks, closes RTCPeerConnection, and unsubscribes.
      session.stop();
      expect(session.isClosed()).toBe(true);
      expect(videoTrack.stop).toHaveBeenCalledTimes(1);
      expect(audioTrack.stop).toHaveBeenCalledTimes(1);
      expect(pc.close).toHaveBeenCalledTimes(1);
      expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
      // Idempotent second stop.
      session.stop();
      expect(pc.close).toHaveBeenCalledTimes(1);
    });

    it('tolerates unknown_command from get_client_config by falling back to empty iceServers', async () => {
      mockWebSocketRequest.mockImplementation(async (payload) => {
        if (payload.type === 'camera/webrtc/get_client_config') {
          return {
            success: false,
            error: { code: 'unknown_command', message: 'Unknown command.' },
          };
        }
        return { success: true };
      });

      const onError = jest.fn();
      const session = webrtc.startWebRtcSession('camera.front_door', { onError });
      await flushMicrotasks();

      expect(createdPeerConnections).toHaveLength(1);
      expect(createdPeerConnections[0].config).toEqual({ iceServers: [] });
      expect(activeSubscriptions).toHaveLength(1);
      expect(onError).not.toHaveBeenCalled();
      session.stop();
    });

    it('creates optional data channel when get_client_config specifies one', async () => {
      mockWebSocketRequest.mockImplementation(async (payload) => {
        if (payload.type === 'camera/webrtc/get_client_config') {
          return {
            success: true,
            result: {
              configuration: { iceServers: [] },
              dataChannel: 'nest-data',
            },
          };
        }
        return { success: true };
      });

      const session = webrtc.startWebRtcSession('camera.front_door');
      await flushMicrotasks();

      expect(createdPeerConnections[0].createDataChannel).toHaveBeenCalledWith('nest-data');
      session.stop();
    });

    it('marks server-wide unsupported when camera/webrtc/offer returns unknown_command', async () => {
      const onError = jest.fn();
      webrtc.startWebRtcSession('camera.front_door', { onError });
      await flushMicrotasks();

      const sub = activeSubscriptions[0];
      sub.onResult({
        success: false,
        error: { code: 'unknown_command', message: 'Unknown command.' },
      });

      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({
          reason: 'webrtc-offer-unknown_command',
          unsupported: true,
        })
      );
      expect(webrtc.isWebRtcUnsupported('camera.front_door')).toBe(true);
      expect(webrtc.isWebRtcUnsupported('camera.backyard')).toBe(true);
      expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
      expect(createdPeerConnections[0].close).toHaveBeenCalledTimes(1);
    });

    it('caches entity-level unsupported error without blacklisting other cameras', async () => {
      const onError = jest.fn();
      webrtc.startWebRtcSession('camera.front_door', { onError });
      await flushMicrotasks();

      activeSubscriptions[0].onEvent({
        type: 'error',
        code: 'webrtc_offer_failed',
        message: 'Camera does not support WebRTC',
      });

      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({
          reason: 'webrtc-error-webrtc_offer_failed',
          unsupported: true,
        })
      );
      expect(webrtc.isWebRtcUnsupported('camera.front_door')).toBe(true);
      expect(webrtc.isWebRtcUnsupported('camera.backyard')).toBe(false);
    });

    it('times out stalled negotiation and tears down cleanly', async () => {
      const onError = jest.fn();
      const session = webrtc.startWebRtcSession('camera.front_door', {
        timeoutMs: 5000,
        onError,
      });
      await flushMicrotasks();

      jest.advanceTimersByTime(5000);
      expect(session.isClosed()).toBe(true);
      expect(createdPeerConnections[0].close).toHaveBeenCalledTimes(1);
      expect(activeSubscriptions[0].unsubscribe).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({ reason: 'webrtc-timeout', unsupported: false })
      );
    });

    it('drops stale offer subscription on WebSocket close without killing an already-connected stream', async () => {
      const onError = jest.fn();
      const session = webrtc.startWebRtcSession('camera.front_door', { onError });
      await flushMicrotasks();

      const pc = createdPeerConnections[0];
      const sub = activeSubscriptions[0];
      pc.connectionState = 'connected';
      pc.onconnectionstatechange();

      mockWebSocket.emit('close', { intentional: false });
      expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
      expect(session.isClosed()).toBe(false);
      expect(pc.close).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();

      session.stop();
    });
  });

  describe('Live tile previews, expanded viewer handoff, fallback, and audio toggle', () => {
    const createPreviewTile = () => {
      const tile = document.createElement('button');
      tile.innerHTML = `
        <div class="camera-tile-visual">
          <video class="camera-tile-preview-video" muted autoplay playsinline></video>
          <img class="camera-tile-preview-image" data-camera-buffer-active="true" alt="">
          <img class="camera-tile-preview-image" data-camera-buffer-active="false" alt="">
          <div class="camera-tile-fallback"></div>
        </div>
        <div class="camera-tile-preview-badge">
          <span class="camera-tile-preview-dot"></span>
          <span class="camera-tile-preview-badge-label"></span>
        </div>
        <span class="camera-tile-preview-status"></span>
      `;
      document.body.appendChild(tile);
      return tile;
    };

    it('negotiates through the pin relay, enables audio on arrival and stops on hide and unload', async () => {
      const { createCameraPinSocket, createCameraPinRelay } = require('../../src/camera-pin.js');
      const { normalizeDesktopPinActionRequest } = require('../../src/desktop-pin-ipc.cjs');
      const id = 'camera.front_door';
      const tile = createPreviewTile();
      const mute = document.createElement('button');
      mute.className = 'desktop-pin-camera-mute';
      mute.hidden = true;
      tile.appendChild(mute);
      const relay = createCameraPinRelay(mockWebSocket, (_, signal) => socket.receive(signal));
      const socket = createCameraPinSocket(id, {
        requestDesktopPinAction: (entityId, action, payload) =>
          relay(entityId, normalizeDesktopPinActionRequest(entityId, action, payload).payload),
      });
      camera.mountCameraPreview(tile, id, 'live', socket);
      await jest.advanceTimersByTimeAsync(0);
      const pc = createdPeerConnections[0];
      const sub = activeSubscriptions[0];
      sub.onEvent({ type: 'session', session_id: 'pin' });
      sub.onEvent({ type: 'answer', answer: 'v=0' });
      await flushMicrotasks();
      const video = tile.querySelector('video');
      const track = createMockTrack('video');
      const stream = createMockMediaStream([track]);
      pc.ontrack({ track, streams: [stream] });
      video.onloadeddata();
      expect(mute.hidden).toBe(true);
      const audio = createMockTrack('audio');
      stream.addTrack(audio);
      pc.ontrack({ track: audio, streams: [stream] });
      expect(mute.hidden).toBe(false);
      expect(video.muted).toBe(true);
      mute.click();
      expect(video.muted).toBe(false);
      expect(mute.textContent).toBe('Mute');
      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(pc.close).toHaveBeenCalledTimes(1);
      expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
      expect(mute.hidden).toBe(true);
      expect(video.srcObject).toBeNull();
      visibilityState = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await jest.advanceTimersByTimeAsync(0);
      expect(createdPeerConnections).toHaveLength(2);
      window.dispatchEvent(new Event('beforeunload'));
      expect(activeSubscriptions[1].unsubscribe).toHaveBeenCalledTimes(1);
      expect(createdPeerConnections[1].close).toHaveBeenCalledTimes(1);
    });

    const startAndCompleteWebRtcTile = async (tile, { withAudio = true } = {}) => {
      const video = tile.querySelector('.camera-tile-preview-video');
      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await jest.advanceTimersByTimeAsync(0);
      await flushMicrotasks();

      const pc = createdPeerConnections[createdPeerConnections.length - 1];
      const sub = activeSubscriptions[activeSubscriptions.length - 1];
      const videoTrack = createMockTrack('video');
      const tracks = [videoTrack];
      let audioTrack = null;
      if (withAudio) {
        audioTrack = createMockTrack('audio');
        tracks.push(audioTrack);
      }
      const stream = createMockMediaStream(tracks);
      sub.onEvent({ type: 'session', session_id: 'sess-tile-1' });
      sub.onEvent({ type: 'answer', answer: 'v=0\r\ns=answer\r\n' });
      await flushMicrotasks();
      pc.ontrack({ track: videoTrack, streams: [stream] });
      if (audioTrack) pc.ontrack({ track: audioTrack, streams: [stream] });
      video.onloadeddata();
      return { video, pc, sub, stream, videoTrack, audioTrack };
    };

    it('uses WebRTC first in live tile previews and hands off seamlessly to the expanded viewer without restarting', async () => {
      const tile = createPreviewTile();
      const visual = tile.querySelector('.camera-tile-visual');
      const { video, pc, sub, stream, videoTrack, audioTrack } = await startAndCompleteWebRtcTile(
        tile,
        { withAudio: true }
      );

      expect(video.srcObject).toBe(stream);
      expect(tile.dataset.cameraPreviewState).toBe('ready');
      expect(tile.dataset.cameraPreviewSource).toBe('video');
      expect(mockHls).not.toHaveBeenCalled();

      // Open expanded preview -> moves the same visual/video without tearing down WebRTC.
      await camera.openCamera('camera.front_door', { sourceTile: tile });
      const expanded = document.querySelector('.camera-expanded-preview');
      expect(expanded).toBeTruthy();
      expect(expanded.querySelector('.camera-expanded-preview-stage .camera-tile-visual')).toBe(
        visual
      );
      expect(createdPeerConnections).toHaveLength(1);
      expect(pc.close).not.toHaveBeenCalled();
      expect(sub.unsubscribe).not.toHaveBeenCalled();

      // Audio toggle is shown, starting muted for autoplay reliability.
      const muteBtn = expanded.querySelector('.camera-expanded-preview-mute');
      expect(muteBtn).toBeTruthy();
      expect(muteBtn.hidden).toBe(false);
      expect(video.muted).toBe(true);
      expect(muteBtn.textContent).toBe('Unmute');
      expect(muteBtn.getAttribute('aria-label')).toBe('Unmute');
      expect(muteBtn.dataset.muted).toBe('true');

      // Clicking Unmute unmutes the active WebRTC video and updates label.
      muteBtn.click();
      expect(video.muted).toBe(false);
      expect(muteBtn.textContent).toBe('Mute');
      expect(muteBtn.getAttribute('aria-label')).toBe('Mute');
      expect(muteBtn.dataset.muted).toBe('false');
      expect(muteBtn.classList.contains('active')).toBe(true);

      // Clicking Mute mutes again.
      muteBtn.click();
      expect(video.muted).toBe(true);
      expect(muteBtn.textContent).toBe('Unmute');
      expect(muteBtn.dataset.muted).toBe('true');

      // Re-unmute, then close expanded viewer -> tile returns muted while keeping WebRTC alive.
      muteBtn.click();
      expect(video.muted).toBe(false);
      expanded.querySelector('.camera-expanded-preview-close').click();
      expect(document.querySelector('.camera-expanded-preview')).toBeNull();
      expect(video.muted).toBe(true);
      expect(pc.close).not.toHaveBeenCalled();
      expect(videoTrack.stop).not.toHaveBeenCalled();
      expect(audioTrack.stop).not.toHaveBeenCalled();

      // Re-mounting the tile during a UI re-render reuses the live WebRTC stream.
      expect(camera.mountCameraPreview(tile, 'camera.front_door', 'live')).toBe(true);
      expect(createdPeerConnections).toHaveLength(1);

      // Disposing tears down WebRTC completely.
      camera.disposeCameraPreview(tile);
      expect(pc.close).toHaveBeenCalledTimes(1);
      expect(videoTrack.stop).toHaveBeenCalledTimes(1);
      expect(audioTrack.stop).toHaveBeenCalledTimes(1);
      expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
      expect(video.srcObject).toBeNull();
    });

    it('hides the audio toggle in the expanded viewer when the WebRTC stream has no audio track and reveals it if audio arrives later', async () => {
      const tile = createPreviewTile();
      const { pc, stream } = await startAndCompleteWebRtcTile(tile, { withAudio: false });

      await camera.openCamera('camera.front_door', { sourceTile: tile });
      const expanded = document.querySelector('.camera-expanded-preview');
      const closeBtn = expanded.querySelector('.camera-expanded-preview-close');
      const muteBtn = expanded.querySelector('.camera-expanded-preview-mute');
      const reconnectBtn = expanded.querySelector('.camera-expanded-preview-reconnect');
      expect(muteBtn.hidden).toBe(true);

      // Tab skips hidden mute button and lands on Reconnect.
      closeBtn.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      expect(document.activeElement).toBe(reconnectBtn);

      // Late audio track arrives -> mute button appears and joins Tab order.
      const lateAudio = createMockTrack('audio');
      stream.addTrack(lateAudio);
      pc.ontrack({ track: lateAudio, streams: [stream] });
      expect(muteBtn.hidden).toBe(false);

      closeBtn.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      expect(document.activeElement).toBe(muteBtn);
    });

    it('clears cached WebRTC unsupported entities when Home Assistant reconnects (auth_ok)', async () => {
      const tile = createPreviewTile();
      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await jest.advanceTimersByTimeAsync(0);
      await flushMicrotasks();

      activeSubscriptions[0].onResult({
        success: false,
        error: { code: 'unknown_command', message: 'Unknown command.' },
      });
      await flushMicrotasks();
      expect(webrtc.isWebRtcUnsupported('camera.front_door')).toBe(true);

      mockWebSocket.emit('message', { type: 'auth_ok' });
      expect(webrtc.isWebRtcUnsupported('camera.front_door')).toBe(false);
    });

    it('falls back gracefully to HLS when camera/webrtc/offer returns unknown_command, caches unsupported, and clears cache on Reconnect', async () => {
      const tile = createPreviewTile();
      const video = tile.querySelector('.camera-tile-preview-video');

      camera.mountCameraPreview(tile, 'camera.front_door', 'live');
      await jest.advanceTimersByTimeAsync(0);
      await flushMicrotasks();

      expect(createdPeerConnections).toHaveLength(1);
      activeSubscriptions[0].onResult({
        success: false,
        error: { code: 'unknown_command', message: 'Unknown command.' },
      });
      await flushMicrotasks();

      // Automatically fell back to HLS.
      expect(createdPeerConnections[0].close).toHaveBeenCalledTimes(1);
      expect(mockHls).toHaveBeenCalledTimes(1);
      expect(mockHlsInstance.loadSource).toHaveBeenCalledWith(
        'ha://hls/api/hls/master_playlist.m3u8'
      );
      video.onloadeddata();
      expect(tile.dataset.cameraPreviewState).toBe('ready');

      // Scroll out of view and back -> skips WebRTC straight to HLS because unsupported is cached.
      intersectionCallback([{ target: tile, isIntersecting: false }]);
      intersectionCallback([{ target: tile, isIntersecting: true }]);
      await jest.advanceTimersByTimeAsync(200);
      await flushMicrotasks();

      expect(createdPeerConnections).toHaveLength(1);
      expect(mockHls).toHaveBeenCalledTimes(2);
      video.onloadeddata();

      // Open expanded preview and click Reconnect -> clears WebRTC unsupported cache and retries WebRTC!
      await camera.openCamera('camera.front_door', { sourceTile: tile });
      const reconnectBtn = document.querySelector('.camera-expanded-preview-reconnect');
      const reconnectPromise = reconnectBtn.onclick(new MouseEvent('click', { bubbles: true }));
      await jest.advanceTimersByTimeAsync(150);
      await reconnectPromise;
      await jest.advanceTimersByTimeAsync(0);
      await flushMicrotasks();

      expect(createdPeerConnections).toHaveLength(2);
      expect(webrtc.isWebRtcUnsupported('camera.front_door')).toBe(false);
    });

    it('reuses watchVideoProgress stall watchdog for WebRTC and falls back to HLS on stall', async () => {
      const tile = createPreviewTile();
      const { video, pc } = await startAndCompleteWebRtcTile(tile, { withAudio: false });

      let currentTime = 1;
      Object.defineProperty(video, 'currentTime', {
        configurable: true,
        get: () => currentTime,
      });

      // Advancing time keeps WebRTC alive.
      await jest.advanceTimersByTimeAsync(5000);
      currentTime = 6;
      await jest.advanceTimersByTimeAsync(5000);
      expect(pc.close).not.toHaveBeenCalled();
      expect(mockHls).not.toHaveBeenCalled();

      // Freezing currentTime for 15s triggers watchdog -> WebRTC torn down -> falls back to HLS.
      await jest.advanceTimersByTimeAsync(15000);
      await flushMicrotasks();
      expect(pc.close).toHaveBeenCalledTimes(1);
      expect(mockHls).toHaveBeenCalledTimes(1);
    });

    it('tears down WebRTC cleanly when the window becomes hidden', async () => {
      const tile = createPreviewTile();
      const { video, pc, sub, videoTrack } = await startAndCompleteWebRtcTile(tile, {
        withAudio: false,
      });

      visibilityState = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));

      expect(pc.close).toHaveBeenCalledTimes(1);
      expect(videoTrack.stop).toHaveBeenCalledTimes(1);
      expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
      expect(video.srcObject).toBeNull();
      expect(tile.dataset.cameraPreviewState).toBe('paused');
    });
  });

  describe('Full camera modal (openCamera without sourceTile)', () => {
    it('negotiates WebRTC on Live, toggles audio mute/unmute, and tears down on Snapshot and Close', async () => {
      await camera.openCamera('camera.front_door');
      const modal = document.querySelector('.camera-modal');
      expect(modal).toBeTruthy();

      modal.querySelector('#live-btn').click();
      await flushMicrotasks();

      expect(createdPeerConnections).toHaveLength(1);
      const pc = createdPeerConnections[0];
      const sub = activeSubscriptions[0];
      const video = modal.querySelector('video.camera-video');
      const muteBtn = modal.querySelector('#mute-btn');
      expect(muteBtn.hidden).toBe(true);

      const videoTrack = createMockTrack('video');
      const audioTrack = createMockTrack('audio');
      const stream = createMockMediaStream([videoTrack, audioTrack]);
      sub.onEvent({ type: 'session', session_id: 'sess-modal-1' });
      sub.onEvent({ type: 'answer', answer: 'v=0\r\ns=answer\r\n' });
      await flushMicrotasks();
      pc.ontrack({ track: videoTrack, streams: [stream] });
      video.dispatchEvent(new Event('loadeddata'));

      expect(video.srcObject).toBe(stream);
      expect(modal.querySelector('.camera-info-updated').textContent).toBe('Live now');
      expect(muteBtn.hidden).toBe(false);
      expect(video.muted).toBe(true);
      expect(muteBtn.getAttribute('aria-pressed')).toBe('true');

      // Toggle unmute/mute
      muteBtn.click();
      expect(video.muted).toBe(false);
      expect(muteBtn.getAttribute('aria-pressed')).toBe('false');

      muteBtn.click();
      expect(video.muted).toBe(true);
      expect(muteBtn.getAttribute('aria-pressed')).toBe('true');

      // Switch to Snapshot -> tears down WebRTC cleanly
      modal.querySelector('#snapshot-btn').click();
      expect(pc.close).toHaveBeenCalledTimes(1);
      expect(videoTrack.stop).toHaveBeenCalledTimes(1);
      expect(audioTrack.stop).toHaveBeenCalledTimes(1);
      expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
      expect(video.srcObject).toBeNull();
      expect(muteBtn.hidden).toBe(true);

      modal.querySelector('.close-btn').click();
    });

    it('falls back to HLS in the camera modal when WebRTC is unsupported and skips WebRTC on subsequent opens', async () => {
      await camera.openCamera('camera.front_door');
      let modal = document.querySelector('.camera-modal');
      modal.querySelector('#live-btn').click();
      await flushMicrotasks();

      expect(createdPeerConnections).toHaveLength(1);
      activeSubscriptions[0].onEvent({
        type: 'error',
        code: 'not_supported',
        message: 'WebRTC is not supported',
      });
      await flushMicrotasks();

      expect(createdPeerConnections[0].close).toHaveBeenCalledTimes(1);
      expect(mockHls).toHaveBeenCalledTimes(1);
      modal.querySelector('.close-btn').click();

      // Re-open modal -> skips WebRTC straight to HLS because camera is cached as unsupported.
      await camera.openCamera('camera.front_door');
      modal = document.querySelector('.camera-modal');
      modal.querySelector('#live-btn').click();
      await flushMicrotasks();

      expect(createdPeerConnections).toHaveLength(1);
      expect(mockHls).toHaveBeenCalledTimes(2);
      modal.querySelector('.close-btn').click();
    });
  });
});
