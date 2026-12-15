const {
  supportsLiveTrayValues,
} = require('../../packages/widget-renderer/src/release-features.cjs');
const { createElectronHost } = require('@hadw/renderer/electron-host.js');

describe('live tray values availability', () => {
  it.each([
    ['4.2.2', true],
    ['4.3.0-beta.1', true],
    ['3.10.0-beta.9', true],
    ['4.3.0-rc.1', true],
    ['', true],
    ['dev', true],
  ])('enables main and renderer consistently for %s', (version, expected) => {
    expect(supportsLiveTrayValues(version)).toBe(expected);
    expect(createElectronHost({}, version).capabilities.supportsTray).toBe(expected);
  });
});
