/** @jest-environment node */
const { createDisplayIdentities } = require('../../src/main/display-identities.cjs');
const { createLayerPlacement } = require('../../src/main/layer-shell.cjs');
const { createPinGeometry } = require('../../src/main/pin-geometry.cjs');
const {
  createWindowTransparency,
  createWindowEffects,
} = require('../../src/main/window-effects.cjs');

test('an invalidated display read cannot overwrite a newer inventory', async () => {
  const pending = [];
  const displays = createDisplayIdentities({
    process: { platform: 'win32' },
    createDisplayIdentityScreen: (_, identities) => ({ identities }),
    loadWindowsDisplayIdentities: () => new Promise((resolve) => pending.push(resolve)),
  });
  const first = displays.refreshDisplayIdentities();
  displays.invalidateDisplayIdentities();
  const second = displays.refreshDisplayIdentities();
  pending[1]({ 1: 'new' });
  await second;
  pending[0]({ 1: 'old' });
  await first;
  await displays.ensureDisplayIdentities('1');
  expect(pending).toHaveLength(2);
  expect(displays.electronScreen.identities()).toEqual({ 1: 'new' });
});

test('layer coordinates are relative to the output while pin work areas stay global', () => {
  const workArea = { x: -1600, y: 25, width: 1600, height: 875 };
  const electronScreen = {
    getPrimaryDisplay: () => ({ id: 7, bounds: { ...workArea, y: 0, height: 900 }, workArea }),
    getDisplayMatching: () => null,
  };
  const placement = createLayerPlacement({ electronScreen, isHyprland: () => false });
  expect(placement.getLayerPlacementMonitor()).toMatchObject({
    name: '7',
    workArea: { ...workArea, x: 0 },
  });
  expect(createPinGeometry({ electronScreen }).getDesktopPinWorkArea({})).toEqual(workArea);
});

test('a transparent pin keeps its background clear and native opacity at one', () => {
  const pin = { isDestroyed: () => false, setOpacity: jest.fn(), setBackgroundColor: jest.fn() };
  const transparency = createWindowTransparency({ shouldUseTransparentWindow: () => true });
  const effects = createWindowEffects(transparency);
  const config = { opacity: 0.7, frostedGlass: true };
  effects.applyDesktopPinWindowEffects(pin, config);
  expect(pin.setBackgroundColor).toHaveBeenCalledWith('#00000000');
  expect(transparency.applyWindowOpacity(pin, 0.7, config)).toBe(0.7);
  expect(pin.setOpacity).toHaveBeenCalledWith(1);
});
