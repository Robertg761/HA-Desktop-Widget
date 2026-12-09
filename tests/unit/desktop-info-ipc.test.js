/** @jest-environment node */
// get-desktop-info: what the first-run welcome step and the Next card ask main about the desktop.
// It must not touch safe storage, because asking which backend it uses opens a keyring unlock
// prompt on KDE or a locked GNOME keyring, over the very first screen.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

function registerHandler({
  hyprland,
  layerMode,
  trayHostMissing = false,
  accessibilityGranted = true,
}) {
  const handlers = {};
  const start = mainSource.indexOf("ipcRoutes.handle('get-desktop-info'");
  const end = mainSource.indexOf("ipcRoutes.handle('get-desktop-integration'", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const safeStorageTouched = jest.fn();
  const safeStorage = new Proxy(
    {},
    {
      get(_target, property) {
        safeStorageTouched(property);
        throw new Error(`safeStorage.${String(property)} was used`);
      },
    }
  );
  const systemPreferences = {};
  const isAccessibilityGranted = jest.fn(() => accessibilityGranted);
  vm.runInNewContext(mainSource.slice(start, end), {
    ipcRoutes: { handle: (channel, callback) => (handlers[channel] = callback) },
    isHyprland: () => hyprland,
    isLayerShellChildProcess: layerMode,
    trayHostMissing,
    systemPreferences,
    isAccessibilityGranted,
    safeStorage,
  });
  return { handler: handlers['get-desktop-info'], safeStorageTouched, isAccessibilityGranted };
}

describe('get-desktop-info IPC', () => {
  test.each([
    [true, true],
    [true, false],
    [false, false],
  ])('reports Hyprland %p and layer mode %p, and nothing else', (hyprland, layerMode) => {
    const { handler, safeStorageTouched } = registerHandler({ hyprland, layerMode });
    expect(handler({})).toEqual({
      hyprland,
      layerMode,
      trayMissing: false,
      accessibilityGranted: true,
    });
    expect(safeStorageTouched).not.toHaveBeenCalled();
  });

  test('says when no tray host answered, so nothing points at an icon that is not there', () => {
    const { handler } = registerHandler({
      hyprland: false,
      layerMode: false,
      trayHostMissing: true,
    });
    expect(handler({}).trayMissing).toBe(true);
  });

  test('says whether the popup hotkey may listen yet, without raising the system prompt', () => {
    const { handler, isAccessibilityGranted } = registerHandler({
      hyprland: false,
      layerMode: false,
      accessibilityGranted: false,
    });

    expect(handler({}).accessibilityGranted).toBe(false);
    // Asked with no `prompt`: only setting a hotkey may show the macOS dialog.
    expect(isAccessibilityGranted).toHaveBeenCalledTimes(1);
    expect(isAccessibilityGranted.mock.calls[0][0].prompt).toBeUndefined();
  });
});
