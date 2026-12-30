// Only the main widget owns the local push subscription. Forget it before the transport
// resubscribes on another server, and ignore IPC replies from an earlier login.
export function createMobileAppClient({ websocket, api, enabled }) {
  let generation = 0;
  let unsubscribe;
  let hook;
  let timer;
  let busy = false;
  let dirty = false;
  let missing;

  function stop() {
    generation++;
    clearTimeout(timer);
    unsubscribe?.();
    unsubscribe = hook = missing = null;
    busy = dirty = false;
  }

  async function update() {
    if (!enabled() || !websocket.isConnected()) return stop();
    if (busy) {
      dirty = true;
      return;
    }
    busy = true;
    clearTimeout(timer);
    const epoch = generation;
    const url = websocket.getActiveUrl();
    const deleted = missing;
    missing = null;
    try {
      const id = await api.syncMobileApp(url, deleted);
      if (
        generation !== epoch ||
        !enabled() ||
        !websocket.isConnected() ||
        url !== websocket.getActiveUrl()
      )
        return;
      if (id === hook && unsubscribe) return;
      unsubscribe?.();
      unsubscribe = null;
      hook = id;
      if (typeof id !== 'string' || !id) return;
      unsubscribe = websocket.subscribeMessage(
        { type: 'mobile_app/push_notification_channel', webhook_id: id },
        (event) => {
          if (epoch === generation && hook === id && enabled()) {
            void api.receiveMobileAppPush(id, event).catch(() => {});
          }
        },
        {
          onResult: (result) => {
            if (epoch !== generation || hook !== id || result.success) return;
            unsubscribe?.();
            unsubscribe = null;
            if (result.error?.code === 'not_found') missing = id;
          },
        }
      );
    } catch {
      // Retry on the next heartbeat, without logging the webhook or notification contents.
    } finally {
      if (epoch === generation) {
        busy = false;
        timer = setTimeout(update, dirty ? 0 : 60000);
        dirty = false;
      }
    }
  }

  return { stop, update };
}
