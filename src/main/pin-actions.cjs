/** Correlate pin commands with replies from the main renderer. */

function createPinActionsController(runtime) {
  const { mainT, isPlainObject } = runtime;

  const DESKTOP_PIN_ACTION_RESPONSE_TIMEOUT_MS = 30000;
  const pendingDesktopPinActionRequests = new Map();

  let nextDesktopPinActionRequestId = 1;

  function normalizeDesktopPinActionError(error) {
    if (isPlainObject(error)) {
      return {
        ...error,
        message:
          typeof error.message === 'string' && error.message.trim()
            ? error.message
            : mainT('Desktop pin action failed'),
      };
    }
    if (typeof error === 'string' && error.trim()) {
      return { message: error };
    }
    return { message: mainT('Desktop pin action failed') };
  }

  function normalizeDesktopPinActionResponse(response) {
    if (!isPlainObject(response)) {
      return { success: true, result: response };
    }

    if (response.success === false) {
      return {
        success: false,
        error: normalizeDesktopPinActionError(response.error),
      };
    }

    return { success: true, ...response };
  }

  function createDesktopPinActionRequestId() {
    const requestId = `desktop-pin-action-${Date.now()}-${nextDesktopPinActionRequestId}`;
    nextDesktopPinActionRequestId += 1;
    return requestId;
  }

  function settleDesktopPinActionRequest(requestId, settle, value) {
    const pending = pendingDesktopPinActionRequests.get(requestId);
    if (!pending) return false;

    pendingDesktopPinActionRequests.delete(requestId);
    clearTimeout(pending.timeoutId);
    pending[settle](value);
    return true;
  }

  function forwardDesktopPinActionToMainWindow(entityId, action, payload = {}, options = {}) {
    if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) {
      return Promise.resolve({ success: false, error: 'Main window is not available' });
    }

    const requestPayload = {
      entityId,
      action,
      payload: isPlainObject(payload) ? payload : {},
    };

    if (!options.awaitResponse) {
      runtime.mainWindow.webContents.send('desktop-pin-action-requested', requestPayload);
      return Promise.resolve({ success: true, forwarded: true });
    }

    const requestId = createDesktopPinActionRequestId();
    requestPayload.requestId = requestId;

    return new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        settleDesktopPinActionRequest(
          requestId,
          'reject',
          new Error(`Timed out waiting for desktop pin action response: ${action}`)
        );
      }, DESKTOP_PIN_ACTION_RESPONSE_TIMEOUT_MS);

      pendingDesktopPinActionRequests.set(requestId, {
        resolve: (response) => resolve(normalizeDesktopPinActionResponse(response)),
        reject,
        timeoutId,
      });

      try {
        runtime.mainWindow.webContents.send('desktop-pin-action-requested', requestPayload);
      } catch (error) {
        settleDesktopPinActionRequest(requestId, 'reject', error);
      }
    });
  }

  return {
    normalizeDesktopPinActionError,
    normalizeDesktopPinActionResponse,
    settleDesktopPinActionRequest,
    forwardDesktopPinActionToMainWindow,
  };
}

module.exports = { createPinActionsController };
