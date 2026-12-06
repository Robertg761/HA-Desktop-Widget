/** @jest-environment node */
// get-desktop-info: what the first-run welcome step asks main about the desktop. It must not touch
// safe storage, because asking which backend it uses opens a keyring unlock prompt on KDE or a
// locked GNOME keyring, over the very first screen.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../main.js'), 'utf8');

function registerHandler({ hyprland, layerMode }) {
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
  vm.runInNewContext(mainSource.slice(start, end), {
    ipcRoutes: { handle: (channel, callback) => (handlers[channel] = callback) },
    isHyprland: () => hyprland,
    isLayerShellChildProcess: layerMode,
    safeStorage,
  });
  return { handler: handlers['get-desktop-info'], safeStorageTouched };
}

describe('get-desktop-info IPC', () => {
  test.each([
    [true, true],
    [true, false],
    [false, false],
  ])('reports Hyprland %p and layer mode %p, and nothing else', (hyprland, layerMode) => {
    const { handler, safeStorageTouched } = registerHandler({ hyprland, layerMode });
    expect(handler({})).toEqual({ hyprland, layerMode });
    expect(safeStorageTouched).not.toHaveBeenCalled();
  });
});
