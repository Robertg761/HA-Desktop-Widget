/** @jest-environment node */
const { createPinActionsController } = require('../../src/main/pin-actions.cjs');

function createRuntime() {
  return {
    mainWindow: null,
    mainT: (message) => message,
    isPlainObject: (value) => !!value && typeof value === 'object' && !Array.isArray(value),
  };
}

function createWindow() {
  return { isDestroyed: () => false, webContents: { send: jest.fn() } };
}

describe('desktop pin action forwarding', () => {
  test('uses the current main window and settles concurrent replies exactly once', async () => {
    const runtime = createRuntime();
    const { forwardDesktopPinActionToMainWindow: send, settleDesktopPinActionRequest: settle } =
      createPinActionsController(runtime);
    await expect(send('light.desk', 'toggle')).resolves.toMatchObject({ success: false });

    const first = createWindow();
    runtime.mainWindow = first;
    const a = send('light.desk', 'toggle', {}, { awaitResponse: true });
    const second = createWindow();
    runtime.mainWindow = second;
    const b = send('light.hall', 'toggle', {}, { awaitResponse: true });
    const firstId = first.webContents.send.mock.calls[0][1].requestId;
    const secondId = second.webContents.send.mock.calls[0][1].requestId;

    expect(settle(secondId, 'resolve', false)).toBe(true);
    expect(settle(secondId, 'resolve', true)).toBe(false);
    expect(settle(firstId, 'resolve', { success: false, error: 'offline' })).toBe(true);
    await expect(b).resolves.toEqual({ success: true, result: false });
    await expect(a).resolves.toEqual({ success: false, error: { message: 'offline' } });
  });

  test('expires unanswered requests and ignores a late response', async () => {
    jest.useFakeTimers();
    try {
      const runtime = createRuntime();
      runtime.mainWindow = createWindow();
      const controller = createPinActionsController(runtime);
      const pending = controller.forwardDesktopPinActionToMainWindow(
        'light.desk',
        'toggle',
        {},
        { awaitResponse: true }
      );
      const { requestId } = runtime.mainWindow.webContents.send.mock.calls[0][1];
      jest.advanceTimersByTime(30000);
      await expect(pending).rejects.toThrow('Timed out waiting for desktop pin action response');
      expect(controller.settleDesktopPinActionRequest(requestId, 'resolve', true)).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});
