// Only signaling crosses the window boundary. The pin owns the peer and media elements,
// and the main renderer owns the authenticated socket and one subscription per camera.
export function createCameraPinSocket(entityId, api) {
  let active;
  const send = (payload) => api.requestDesktopPinAction(entityId, 'camera-signal', payload);
  return {
    request(message) {
      return send({ ...message, key: active?.key });
    },
    subscribeMessage(message, onEvent, { onResult }) {
      const key = crypto.randomUUID();
      active = { key, onEvent, onResult };
      send({ ...message, key })
        .then((result) => {
          if (active?.key === key && !result.success) onResult(result);
        })
        .catch(() => {
          if (active?.key === key) onResult({ success: false });
        });
      return () => {
        if (active?.key === key) active = null;
        void send({ type: 'stop', key }).catch(() => {});
      };
    },
    receive({ key, event, result }) {
      if (!active || key !== active.key) return;
      if (result) active.onResult(result);
      else active.onEvent(event);
    },
  };
}

export function createCameraPinRelay(ws, publish) {
  const sessions = new Map();
  function stop(entityId) {
    const session = sessions.get(entityId);
    sessions.delete(entityId);
    session?.unsubscribe?.();
  }
  ws.on('close', () => {
    for (const [entityId, { key }] of sessions) {
      stop(entityId);
      publish(entityId, { key, result: { success: false } });
    }
  });
  return async (entityId, payload) => {
    const { type, key } = payload;
    const session = sessions.get(entityId);
    if (type === 'stop') {
      if (!key || session?.key === key) stop(entityId);
    } else if (type === 'camera/webrtc/offer') {
      stop(entityId);
      const current = { key };
      sessions.set(entityId, current);
      current.unsubscribe = ws.subscribeMessage(
        { type, entity_id: entityId, offer: payload.offer },
        (event) => {
          if (!event || sessions.get(entityId) !== current) return;
          if (event.type === 'session') current.sessionId = event.session_id;
          publish(entityId, { key, event });
        },
        {
          onResult: (result) => {
            if (sessions.get(entityId) === current) publish(entityId, { key, result });
          },
        }
      );
    } else if (type === 'camera/webrtc/candidate') {
      if (!session?.sessionId || session.key !== key) return { success: false };
      return ws.request({
        type,
        entity_id: entityId,
        session_id: session.sessionId,
        candidate: payload.candidate,
      });
    } else if (type === 'camera/stream') {
      return ws.request({ type, entity_id: entityId, format: 'hls' });
    } else if (type === 'camera/webrtc/get_client_config') {
      return ws.request({ type, entity_id: entityId });
    } else {
      return { success: false };
    }
    return { success: true };
  };
}
