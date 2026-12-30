const {
  normalizeStrips,
  editStrip,
  pinnedEntityIds,
  stripSnapshot,
  stripSize,
} = require('../../src/desktop-strips.cjs');
const {
  getDesktopPinWindowBounds,
  clampDesktopPinBounds,
} = require('../../src/desktop-pin-bounds.js');
const workArea = { x: -800, y: 32, width: 800, height: 600 };
const clamp = (bounds, entityId) => clampDesktopPinBounds(bounds, { workArea, entityId });
const ids = Array.from({ length: 9 }, (_, i) => 'light.lamp_' + i);

test('restores only valid strips and distinct members, with the layout determining size', () => {
  const result = normalizeStrips(
    {
      'strip:empty': null,
      'strip:one': { entityIds: [ids[0], ids[0], null, 'strip:2'] },
      'light.fake': { entityIds: ids },
      'strip:desk': {
        entityIds: [{}, ...ids],
        orientation: 'diagonal',
        bounds: { x: 1, y: 1, width: 2, height: 1 },
      },
    },
    clamp
  );
  expect(result).toEqual({
    'strip:desk': {
      entityIds: ids.slice(0, 8),
      orientation: 'horizontal',
      bounds: { x: -800, y: 32, width: 800, height: 90 },
    },
  });
  expect(normalizeStrips(JSON.parse(JSON.stringify(result)), clamp)).toEqual(result);
});

test('reorders, rotates, and respects both limits even for stale menu callbacks', () => {
  const strip = { entityIds: ids.slice(0, 2), orientation: 'horizontal' };
  editStrip(strip, 'remove', ids[0]);
  editStrip(strip, 'later', ids[0]);
  expect(strip.entityIds).toEqual([ids[1], ids[0]]);
  editStrip(strip, 'earlier', ids[0]);
  ids.forEach((id) => editStrip(strip, 'add', id));
  expect(strip.entityIds).toEqual(ids.slice(0, 8));
  editStrip(strip, 'earlier', 'light.missing');
  editStrip(strip, 'remove', ids[3]);
  expect(strip.entityIds).toEqual(ids.slice(0, 8).filter((id) => id !== ids[3]));
  editStrip(strip, 'vertical', ids[1]);
  expect(stripSize(strip)).toEqual({ width: 148, height: 630 });
  expect(
    getDesktopPinWindowBounds(
      { x: -5, y: 10, ...stripSize(strip) },
      { workArea, entityId: 'strip:desk', scale: 1.5 }
    )
  ).toEqual({ x: -222, y: 32, width: 222, height: 600 });
});

test('publishes shared members once and limits each window to its own current readings', () => {
  const strip = { entityIds: ids.slice(0, 2), orientation: 'horizontal' };
  expect(
    pinnedEntityIds({ desktopPins: { [ids[1]]: {} }, desktopStrips: { 'strip:desk': strip } })
  ).toEqual([ids[1], ids[0]]);
  const states = new Map([
    [ids[0], { state: 'on' }],
    [ids[2], { state: 'off' }],
  ]);
  expect(stripSnapshot(strip, states)).toEqual({
    strip: { ...strip, states: { [ids[0]]: { state: 'on' } } },
  });
});
