// The Address check's pure helpers. normalizeAddress is the one place a typed Home Assistant
// address becomes the origin the app connects to; the renderer (connection.js) and the main
// process (ha-oauth.cjs) both use it.

const {
  ADDRESS_CHECK_CODES,
  HOME_ASSISTANT_PORT,
  normalizeAddress,
  withOtherHomeAssistantPort,
} = require('../../src/address-check.cjs');

describe('normalizeAddress', () => {
  test.each([
    // What people type, and the origin the app uses.
    ['homeassistant.local', 'http://homeassistant.local'],
    ['homeassistant.local:8123', 'http://homeassistant.local:8123'],
    ['  homeassistant.local:8123/lovelace/0  ', 'http://homeassistant.local:8123'],
    ['http://homeassistant.local:8123/', 'http://homeassistant.local:8123'],
    ['HTTP://HA.local', 'http://ha.local'],
    ['https://ha.example.com/profile', 'https://ha.example.com'],
    ['192.168.1.10', 'http://192.168.1.10'],
    ['192.168.1.10:8123', 'http://192.168.1.10:8123'],
    ['http://home_assistant:8123', 'http://home_assistant:8123'],
    // A slash or colon short after the scheme is repaired, never read as a host named "http".
    ['http:/ha.local:8123', 'http://ha.local:8123'],
    ['http:ha.local:8123', 'http://ha.local:8123'],
    ['https:/ha.example.com', 'https://ha.example.com'],
    ['http:///ha.local', 'http://ha.local'],
    ['http//ha.local:8123', 'http://ha.local:8123'],
    ['https//ha.example.com', 'https://ha.example.com'],
    // A bare IPv6 address is put in brackets; a bracketed one is kept.
    ['fe80::1', 'http://[fe80::1]'],
    ['http://fd00::20', 'http://[fd00::20]'],
    ['2001:db8::8a2e:370:7334/lovelace', 'http://[2001:db8::8a2e:370:7334]'],
    ['[fd00::20]:8123', 'http://[fd00::20]:8123'],
    ['http://[fd00::20]:8123', 'http://[fd00::20]:8123'],
    // Nabu Casa remote access only speaks https.
    ['abcdef123.ui.nabu.casa', 'https://abcdef123.ui.nabu.casa'],
    ['ABCDEF123.UI.NABU.CASA/lovelace', 'https://abcdef123.ui.nabu.casa'],
    ['http://abcdef123.ui.nabu.casa', 'http://abcdef123.ui.nabu.casa'],
    // A user name or password never reaches the saved address.
    ['http://user:secret@ha.local:8123', 'http://ha.local:8123'],
  ])('reads %p as %p', (typed, expected) => {
    expect(normalizeAddress(typed)).toBe(expected);
  });

  test.each([
    [''],
    ['   '],
    [null],
    [undefined],
    [42],
    ['YOUR_HOME_ASSISTANT_URL'],
    ['HOME_ASSISTANT_URL'],
    ['http://'],
    ['http:/'],
    ['https:'],
    ['file:///tmp/home-assistant'],
    ['ftp://homeassistant.local:8123'],
    ['javascript:alert(1)'],
    ['garbage not a url'],
    ['http://ha local:8123'],
    ['fe80::1%eth0'],
  ])('refuses %p', (typed) => {
    expect(normalizeAddress(typed)).toBeNull();
  });

  // The renderer's Chromium URL parser accepts these by percent-encoding the host.
  test.each([
    ['garbage not a url', 'garbage%20not%20a%20url'],
    ['http://ha local:8123', 'ha%20local'],
    ['http://ha<x>:8123', 'ha%3Cx%3E'],
  ])('refuses %p even when the URL parser encodes its host', (typed, encodedHost) => {
    const RealURL = global.URL;
    global.URL = class ChromiumLikeURL {
      constructor() {
        this.protocol = 'http:';
        this.hostname = encodedHost;
        this.username = '';
        this.password = '';
        this.origin = `http://${encodedHost}:8123`;
      }
    };
    try {
      expect(normalizeAddress(typed)).toBeNull();
    } finally {
      global.URL = RealURL;
    }
  });
});

describe('withOtherHomeAssistantPort', () => {
  test.each([
    // No port: Home Assistant's long-standing port.
    ['http://192.168.1.10', 'http://192.168.1.10:8123'],
    ['https://ha.example.com', 'https://ha.example.com:8123'],
    ['http://[fe80::1]', 'http://[fe80::1]:8123'],
    // Port 8123: no port, where Home Assistant OS installed since 2026.8 answers.
    ['http://homeassistant.local:8123', 'http://homeassistant.local'],
    ['https://ha.example.com:8123', 'https://ha.example.com'],
    // Any other port was chosen on purpose, and Nabu Casa is always on https's own port.
    ['https://abcdef123.ui.nabu.casa', ''],
    ['http://192.168.1.10:8124', ''],
    ['not an address', ''],
  ])('turns %p into %p', (address, expected) => {
    expect(withOtherHomeAssistantPort(address)).toBe(expected);
  });

  test("uses Home Assistant's long-standing port", () => {
    expect(HOME_ASSISTANT_PORT).toBe(8123);
  });
});

test('names the outcome where nothing answered with port 8123 or without it', () => {
  expect(ADDRESS_CHECK_CODES.unreachableOnBothPorts).toBe('OAUTH_SERVER_UNREACHABLE_BOTH_PORTS');
});
