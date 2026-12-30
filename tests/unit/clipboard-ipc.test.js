/** @jest-environment node */
jest.mock('electron', () => ({ clipboard: {} }));
jest.mock('electron-log', () => ({}));

const { clipboard } = require('electron');
const { registerDiagnostics } = require('../../src/main/diagnostics.cjs');

function registerHandler({ writeText = jest.fn(), readText = jest.fn() } = {}) {
  const handlers = new Map();
  Object.assign(clipboard, { writeText, readText });
  registerDiagnostics({
    ipcRoutes: { handle: (channel, callback) => handlers.set(channel, callback) },
  });
  return {
    handler: handlers.get('write-clipboard-text'),
    readTheme: handlers.get('read-theme-code'),
    writeText,
  };
}

describe('write-clipboard-text IPC', () => {
  test('writes text from the main window to the system clipboard', async () => {
    const { handler, writeText } = registerHandler();
    await expect(handler({}, 'report')).resolves.toEqual({ success: true });
    expect(writeText).toHaveBeenCalledWith('report');
  });

  test.each([[null], [42], [{ toString: () => 'x' }], ['x'.repeat(256 * 1024 + 1)]])(
    'rejects non-string or oversized text',
    async (text) => {
      const { handler, writeText } = registerHandler();
      await expect(handler({}, text)).resolves.toEqual({
        success: false,
        error: 'Invalid clipboard text',
      });
      expect(writeText).not.toHaveBeenCalled();
    }
  );

  test('reports a clipboard failure instead of throwing', async () => {
    const writeText = jest.fn(() => {
      throw new Error('no clipboard');
    });
    const { handler } = registerHandler({ writeText });
    await expect(handler({}, 'report')).resolves.toEqual({
      success: false,
      error: 'no clipboard',
    });
  });

  test('reports a rejected clipboard write', async () => {
    const writeText = jest.fn(() => Promise.reject(new Error('clipboard busy')));
    const { handler } = registerHandler({ writeText });
    await expect(handler({}, 'report')).resolves.toEqual({
      success: false,
      error: 'clipboard busy',
    });
  });
});

test('the theme clipboard route only returns decoded appearance values', async () => {
  const readText = jest
    .fn()
    .mockResolvedValueOnce('private clipboard contents')
    .mockResolvedValueOnce('hadw-theme:v1:light:8839ef:eff1f5:1:0');
  const { readTheme } = registerHandler({ readText });
  await expect(readTheme()).resolves.toBeNull();
  await expect(readTheme()).resolves.toEqual({
    theme: 'light',
    accentColor: '#8839EF',
    backgroundColor: '#EFF1F5',
    opacity: 1,
    frostedGlass: false,
  });
});
