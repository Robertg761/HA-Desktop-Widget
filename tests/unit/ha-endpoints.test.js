/**
 * @jest-environment node
 */

const {
  getAlternateHomeAssistantUrl,
  getFallbackHomeAssistantUrl,
  getHomeAssistantUrls,
  hasFallbackHomeAssistantUrl,
  resolveActiveHomeAssistantUrl,
} = require('../../src/ha-endpoints.cjs');

describe('ha-endpoints', () => {
  test('returns primary and normalized distinct fallback URLs in order', () => {
    const config = {
      homeAssistant: {
        url: 'http://homeassistant.local:8123/',
        fallbackUrl: 'https://demo.ui.nabu.casa/',
      },
    };
    expect(getFallbackHomeAssistantUrl(config)).toBe('https://demo.ui.nabu.casa');
    expect(getHomeAssistantUrls(config)).toEqual([
      'http://homeassistant.local:8123',
      'https://demo.ui.nabu.casa',
    ]);
    expect(hasFallbackHomeAssistantUrl(config)).toBe(true);
  });

  test('ignores fallback URL when empty, invalid, or identical to primary', () => {
    expect(
      getHomeAssistantUrls({
        homeAssistant: {
          url: 'http://homeassistant.local:8123',
          fallbackUrl: 'http://homeassistant.local:8123/',
        },
      })
    ).toEqual(['http://homeassistant.local:8123']);

    expect(
      hasFallbackHomeAssistantUrl({
        homeAssistant: {
          url: 'http://homeassistant.local:8123',
          fallbackUrl: 'not a valid url',
        },
      })
    ).toBe(false);
  });

  test('resolves active URL only from configured endpoints and picks alternate on failure', () => {
    const config = {
      homeAssistant: {
        url: 'http://homeassistant.local:8123',
        fallbackUrl: 'https://demo.ui.nabu.casa',
      },
    };

    expect(resolveActiveHomeAssistantUrl(config, '')).toBe('http://homeassistant.local:8123');
    expect(resolveActiveHomeAssistantUrl(config, 'https://demo.ui.nabu.casa/')).toBe(
      'https://demo.ui.nabu.casa'
    );
    expect(resolveActiveHomeAssistantUrl(config, 'https://evil.example')).toBe(
      'http://homeassistant.local:8123'
    );

    expect(getAlternateHomeAssistantUrl(config, 'http://homeassistant.local:8123')).toBe(
      'https://demo.ui.nabu.casa'
    );
    expect(getAlternateHomeAssistantUrl(config, 'https://demo.ui.nabu.casa')).toBe(
      'http://homeassistant.local:8123'
    );
  });
});
