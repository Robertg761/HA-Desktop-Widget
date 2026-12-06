const fs = require('fs');
const os = require('os');
const path = require('path');
const nodeCrypto = require('crypto');
const { pathToFileURL } = require('url');

const { createLocalizationService } = require('../../src/i18n-main.cjs');

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-i18n-'));
}

describe('main localization service', () => {
  let rootDir;
  let bundledDir;
  let userDataDir;
  let fetchMock;

  beforeEach(() => {
    fetchMock = jest.fn();
    rootDir = createTempDir();
    bundledDir = path.join(rootDir, 'locales');
    userDataDir = path.join(rootDir, 'user');
    fs.mkdirSync(bundledDir, { recursive: true });
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(
      path.join(bundledDir, 'en.json'),
      JSON.stringify({
        Hello: 'Hello',
        'Selected language: {{language}}': 'Selected language: {{language}}',
      })
    );
  });

  it('activates bundled German for a German system locale', () => {
    fs.writeFileSync(
      path.join(bundledDir, 'de.json'),
      JSON.stringify({
        Hello: 'Hallo',
        'Selected language: {{language}}': 'Gewählte Sprache: {{language}}',
      })
    );

    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      getDetectedLocale: () => 'de-DE',
      manifestUrl: 'https://example.test/manifest.json',
    });

    const bootstrap = service.getLocaleBootstrap('auto');

    expect(bootstrap.requestedLocale).toBe('de-DE');
    expect(bootstrap.activeLocale).toBe('de');
    expect(bootstrap.usingEnglishFallback).toBe(false);
    expect(bootstrap.messages.Hello).toBe('Hallo');
  });

  it('passes the operating system region on for number and date formats, without choosing the catalog by it', () => {
    fs.writeFileSync(
      path.join(bundledDir, 'de.json'),
      JSON.stringify({ Hello: 'Hallo', 'Selected language: {{language}}': 'Sprache: {{language}}' })
    );
    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      // A German display language on a computer whose region setting is Swiss German.
      getDetectedLocale: () => 'de',
      getSystemLocale: () => 'de_CH',
      manifestUrl: 'https://example.test/manifest.json',
    });

    const bootstrap = service.getLocaleBootstrap('auto');

    expect(bootstrap.activeLocale).toBe('de');
    expect(bootstrap.systemLocale).toBe('de-CH');
    // An explicit language keeps the system region available too, so the renderer can pair them.
    expect(service.getLocaleBootstrap('de').systemLocale).toBe('de-CH');
  });

  it('has no system region when the operating system does not report one', () => {
    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      getDetectedLocale: () => 'en-US',
      getSystemLocale: () => 'not a locale',
      manifestUrl: 'https://example.test/manifest.json',
    });
    expect(service.getLocaleBootstrap('auto').systemLocale).toBe('');
    const withoutOption = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      manifestUrl: 'https://example.test/manifest.json',
    });
    expect(withoutOption.getLocaleBootstrap('auto').systemLocale).toBe('');
  });

  it('uses downloaded German updates and restores bundled German after removal', () => {
    fs.writeFileSync(
      path.join(bundledDir, 'de.json'),
      JSON.stringify({ Hello: 'Hallo', 'Selected language: {{language}}': 'Sprache: {{language}}' })
    );
    const installedDir = path.join(userDataDir, 'locales');
    fs.mkdirSync(installedDir, { recursive: true });
    fs.writeFileSync(
      path.join(installedDir, 'de.json'),
      JSON.stringify({ locale: 'de', version: '1.0.0', messages: { Hello: 'Guten Tag' } })
    );
    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      getDetectedLocale: () => 'de-DE',
    });

    const updated = service.getLocaleBootstrap('auto');
    expect(updated.localeSource).toBe('downloaded');
    expect(updated.messages.Hello).toBe('Guten Tag');
    expect(updated.messages['Selected language: {{language}}']).toBe('Sprache: {{language}}');

    service.removeLocalePack('de');
    const restored = service.getLocaleBootstrap('auto');
    expect(restored.activeLocale).toBe('de');
    expect(restored.localeSource).toBe('bundled');
    expect(restored.messages.Hello).toBe('Hallo');

    fs.writeFileSync(path.join(installedDir, 'de.json'), '{broken');
    expect(service.getLocaleBootstrap('de').messages.Hello).toBe('Hallo');
    expect(fs.existsSync(path.join(installedDir, 'de.json'))).toBe(false);
  });

  it('keeps a quoted error in its own direction in an Arabic message, and only there', () => {
    // An English OS error took the Arabic sentence's direction, so the quote closing its path
    // moved to the far end of the line ("'/home/u/.config/…/config.json").
    const failed = 'Failed to save settings: {{error}}';
    const rollback = '{{error}}. Rollback failed: {{warning}}';
    fs.writeFileSync(
      path.join(bundledDir, 'ar.json'),
      JSON.stringify({
        [failed]: 'تعذّر حفظ الإعدادات: {{error}}',
        [rollback]: '{{error}}. فشل التراجع: {{warning}}',
        'Selected language: {{language}}': 'اللغة: {{language}}',
      })
    );
    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      getDetectedLocale: () => 'en-US',
    });
    const error = "EACCES: permission denied, open '/home/u/config.json'";

    expect(service.translate('ar', failed, { error })).toBe(
      `تعذّر حفظ الإعدادات: \u2068${error}\u2069`
    );
    expect(service.translate('ar', rollback, { error: 'لم يُحفظ', warning: error })).toBe(
      `\u2068لم يُحفظ\u2069. فشل التراجع: \u2068${error}\u2069`
    );
    // The app's own words, an empty error and a left-to-right language get no marks.
    expect(
      service.translate('ar', 'Selected language: {{language}}', { language: 'English' })
    ).toBe('اللغة: English');
    expect(service.translate('ar', failed, { error: '' })).toBe('تعذّر حفظ الإعدادات: ');
    expect(service.translate('en', failed, { error })).toBe(`Failed to save settings: ${error}`);
  });

  it('falls back to bundled English when the detected locale pack is unavailable', () => {
    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      getDetectedLocale: () => 'fr-CA',
      manifestUrl: 'https://example.test/manifest.json',
    });

    const bootstrap = service.getLocaleBootstrap('auto');

    expect(bootstrap.requestedLocale).toBe('fr-CA');
    expect(bootstrap.activeLocale).toBe('en');
    expect(bootstrap.usingEnglishFallback).toBe(true);
    expect(bootstrap.messages.Hello).toBe('Hello');
  });

  it('quarantines a corrupt installed pack and falls back to English', () => {
    const installedDir = path.join(userDataDir, 'locales');
    fs.mkdirSync(installedDir, { recursive: true });
    const installedPath = path.join(installedDir, 'fr.json');
    fs.writeFileSync(installedPath, '{"locale":"fr","messages":', 'utf8');

    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      getDetectedLocale: () => 'fr',
      manifestUrl: 'https://example.test/manifest.json',
    });

    const bootstrap = service.getLocaleBootstrap('fr');
    const quarantinedFiles = fs
      .readdirSync(installedDir)
      .filter((fileName) => fileName.startsWith('fr.json.corrupt-'));

    expect(bootstrap.activeLocale).toBe('en');
    expect(bootstrap.usingEnglishFallback).toBe(true);
    expect(fs.existsSync(installedPath)).toBe(false);
    expect(quarantinedFiles).toHaveLength(1);
  });

  it('rejects unsafe locale codes before building installed pack paths', () => {
    const userConfigPath = path.join(userDataDir, 'config.json');
    fs.writeFileSync(userConfigPath, '{"safe":true}', 'utf8');

    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      getDetectedLocale: () => 'en',
      manifestUrl: 'https://example.test/manifest.json',
    });

    expect(service.normalizeLocaleCode('../config')).toBe('');
    expect(() => service.removeLocalePack('../config')).toThrow();
    expect(fs.existsSync(userConfigPath)).toBe(true);
  });

  it('downloads, validates, and activates a locale pack', async () => {
    const packPayload = {
      locale: 'fr',
      displayName: 'Français',
      englishName: 'French',
      version: '1.0.0',
      minAppVersion: '1.0.0',
      messages: {
        Hello: 'Bonjour',
      },
    };
    const serializedPack = JSON.stringify(packPayload);
    const sha256 = nodeCrypto.createHash('sha256').update(serializedPack).digest('hex');

    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          packs: [
            {
              locale: 'fr',
              displayName: 'Français',
              englishName: 'French',
              version: '1.0.0',
              minAppVersion: '1.0.0',
              downloadUrl: 'https://example.test/fr.json',
              sha256,
            },
          ],
        }),
      })
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => serializedPack });

    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      getDetectedLocale: () => 'en',
      manifestUrl: 'https://example.test/manifest.json',
      fetchImpl: fetchMock,
    });

    const pack = await service.downloadLocalePack('fr');
    const bootstrap = service.getLocaleBootstrap('fr');

    expect(pack.locale).toBe('fr');
    expect(bootstrap.activeLocale).toBe('fr');
    expect(bootstrap.messages.Hello).toBe('Bonjour');
    expect(fs.existsSync(path.join(userDataDir, 'locales', 'fr.json'))).toBe(true);
    expect(
      fs
        .readdirSync(path.join(userDataDir, 'locales'))
        .filter((fileName) => fileName.endsWith('.tmp'))
    ).toEqual([]);
  });

  it('rejects a locale pack when the integrity hash does not match', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          packs: [
            {
              locale: 'fr',
              displayName: 'Français',
              englishName: 'French',
              version: '1.0.0',
              minAppVersion: '1.0.0',
              downloadUrl: 'https://example.test/fr.json',
              sha256: 'bad-hash',
            },
          ],
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            locale: 'fr',
            messages: { Hello: 'Bonjour' },
          }),
      });

    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      getDetectedLocale: () => 'en',
      manifestUrl: 'https://example.test/manifest.json',
      fetchImpl: fetchMock,
    });

    await expect(service.downloadLocalePack('fr')).rejects.toThrow('integrity verification');
  });

  it.each([
    ['another host', 'https://evil.example/fr.json', 'abc'],
    ['plain HTTP', 'http://example.test/fr.json', 'abc'],
    ['a file on this computer', 'file:///etc/hostname', 'abc'],
    ['a folder above the manifest', 'https://example.test/other/fr.json', 'abc'],
    ['no hash', 'https://example.test/packs/fr.json', ''],
  ])(
    'does not download a pack a remote manifest places at %s',
    async (_name, downloadUrl, sha256) => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          packs: [{ locale: 'fr', version: '1.0.0', minAppVersion: '1.0.0', downloadUrl, sha256 }],
        }),
      });

      const service = createLocalizationService({
        bundledDir,
        getUserDataDir: () => userDataDir,
        appVersion: '1.0.0',
        getDetectedLocale: () => 'en',
        manifestUrl: 'https://example.test/packs/manifest.json',
        fetchImpl: fetchMock,
      });

      await expect(service.downloadLocalePack('fr')).rejects.toThrow(
        /not available for download|integrity verification/
      );
      // Only the manifest was fetched: the pack itself was never requested.
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it('loads a local manifest and downloads sibling locale packs in dev mode', async () => {
    const packPayload = {
      locale: 'es',
      displayName: 'Español',
      englishName: 'Spanish',
      version: '1.0.0',
      minAppVersion: '1.0.0',
      messages: {
        Hello: 'Hola',
      },
    };
    const serializedPack = `${JSON.stringify(packPayload, null, 2)}\n`;
    const sha256 = nodeCrypto.createHash('sha256').update(serializedPack).digest('hex');
    const manifestPath = path.join(rootDir, 'manifest.json');
    const packPath = path.join(rootDir, 'es.json');

    fs.writeFileSync(packPath, serializedPack, 'utf8');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        packs: [
          {
            locale: 'es',
            displayName: 'Español',
            englishName: 'Spanish',
            version: '1.0.0',
            minAppVersion: '1.0.0',
            downloadUrl: 'https://example.test/es.json',
            sha256,
          },
        ],
      }),
      'utf8'
    );

    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      getDetectedLocale: () => 'en',
      manifestUrl: pathToFileURL(manifestPath).toString(),
    });

    const packs = await service.listLocalePacks(true);
    const installed = await service.downloadLocalePack('es');
    const bootstrap = service.getLocaleBootstrap('es');

    expect(packs[0].locale).toBe('es');
    expect(packs[0].downloadUrl.startsWith('file://')).toBe(true);
    expect(installed.locale).toBe('es');
    expect(bootstrap.activeLocale).toBe('es');
    expect(bootstrap.messages.Hello).toBe('Hola');
  });

  describe('the first-run offer a manifest carries for a language', () => {
    const listWith = async (offer) => {
      const manifestPath = path.join(rootDir, 'manifest.json');
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({
          packs: [
            {
              locale: 'ar',
              displayName: 'العربية',
              englishName: 'Arabic',
              version: '1.0.0',
              minAppVersion: '1.0.0',
              downloadUrl: 'https://example.test/ar.json',
              sha256: 'a'.repeat(64),
              ...(offer === undefined ? {} : { offer }),
            },
          ],
        }),
        'utf8'
      );
      const service = createLocalizationService({
        bundledDir,
        getUserDataDir: () => userDataDir,
        appVersion: '1.0.0',
        getDetectedLocale: () => 'ar-EG',
        manifestUrl: pathToFileURL(manifestPath).toString(),
      });
      return (await service.listLocalePacks(true))[0];
    };

    it('is passed on to the window as its two lines of text', async () => {
      const pack = await listWith({
        text: 'HA Desktop Widget متوفر باللغة العربية.',
        action: ' تنزيل ',
        somethingElse: 'ignored',
      });

      expect(pack.offer).toEqual({
        text: 'HA Desktop Widget متوفر باللغة العربية.',
        action: 'تنزيل',
      });
    });

    it.each([
      ['none', undefined],
      ['one with no button text', { text: 'متوفر' }],
      ['one that is not text', { text: ['متوفر'], action: { label: 'تنزيل' } }],
      ['a sentence far too long for the welcome step', { text: 'ا'.repeat(400), action: 'تنزيل' }],
      ['a button text far too long for a button', { text: 'متوفر', action: 'ت'.repeat(100) }],
    ])('is left out for %s, so the window falls back to its own words', async (_case, offer) => {
      expect((await listWith(offer)).offer).toBeNull();
    });
  });

  it('propagates manifest fetch failures while preserving installed packs for the UI', async () => {
    const installedDir = path.join(userDataDir, 'locales');
    fs.mkdirSync(installedDir, { recursive: true });
    fs.writeFileSync(
      path.join(installedDir, 'fr.json'),
      JSON.stringify({
        locale: 'fr',
        displayName: 'Français',
        englishName: 'French',
        version: '1.0.0',
        minAppVersion: '1.0.0',
        messages: {
          Hello: 'Bonjour',
        },
      }),
      'utf8'
    );

    fetchMock.mockRejectedValue(new Error('manifest unavailable'));

    const service = createLocalizationService({
      bundledDir,
      getUserDataDir: () => userDataDir,
      appVersion: '1.0.0',
      getDetectedLocale: () => 'en',
      manifestUrl: 'https://example.test/manifest.json',
      fetchImpl: fetchMock,
    });

    await expect(service.listLocalePacks(true)).rejects.toMatchObject({
      message: 'manifest unavailable',
      installedPacks: expect.arrayContaining([
        expect.objectContaining({
          locale: 'fr',
          installed: true,
        }),
      ]),
    });
  });
});
