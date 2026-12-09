/**
 * @jest-environment node
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const tool = require('../../scripts/locale-packs.cjs');

const REPO_ROOT = path.resolve(__dirname, '../..');
const tempRoots = [];

function writeJson(root, relativePath, value) {
  const file = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function readJson(root, relativePath) {
  return JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
}

function git(root, ...args) {
  const result = spawnSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd: root, encoding: 'utf8' }
  );
  return result;
}

function run(root, ...argv) {
  const out = [];
  const err = [];
  const code = tool.main(argv, {
    root,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** Retires `Old` by hand, the way an earlier release's pack text would sit in every pack. */
function withRetiredKey(root) {
  writeJson(root, 'locale-packs/retired-keys.json', {
    Old: { retiredIn: '2.0.0', reason: 'Replaced by Hello' },
  });
  for (const [locale, text] of [
    ['de', 'Alt'],
    ['fr', 'Ancien'],
  ]) {
    const pack = readJson(root, `locale-packs/${locale}.json`);
    pack.messages.Old = text;
    writeJson(root, `locale-packs/${locale}.json`, pack);
  }
  tool.syncManifest(tool.pathsFor(root));
}

/** A tiny but complete set of catalogs: English, a bundled German catalog and two packs. */
function createRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'locale-packs-test-'));
  tempRoots.push(root);
  const english = { Hello: 'Hello', 'Count: {{count}}': 'Count: {{count}}' };
  const german = { Hello: 'Hallo', 'Count: {{count}}': 'Anzahl: {{count}}' };
  const french = { Hello: 'Bonjour', 'Count: {{count}}': 'Nombre : {{count}}' };
  writeJson(root, 'locales/en.json', english);
  writeJson(root, 'locales/de.json', german);
  const pack = (locale, displayName, messages) => ({
    locale,
    displayName,
    englishName: displayName,
    version: '1.0.0',
    minAppVersion: '3.4.1',
    notes: `${displayName} pack`,
    messages,
  });
  writeJson(root, 'locale-packs/retired-keys.json', {});
  writeJson(root, 'locale-packs/de.json', pack('de', 'German', german));
  writeJson(root, 'locale-packs/fr.json', pack('fr', 'French', french));
  writeJson(root, 'locale-packs/manifest.json', {
    generatedAt: '2026-01-01T00:00:00.000Z',
    packs: ['de', 'fr'].map((locale) => ({
      locale,
      displayName: locale,
      englishName: locale,
      version: '1.0.0',
      minAppVersion: '3.4.1',
      downloadUrl: `https://example.invalid/${locale}.json`,
      sha256: '',
      notes: '',
    })),
  });
  tool.syncManifest(tool.pathsFor(root));
  git(root, 'init', '-q');
  // Git for Windows defaults to autocrlf=true, which would rewrite the catalogs on every checkout.
  git(root, 'config', 'core.autocrlf', 'false');
  git(root, 'checkout', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  return root;
}

const newString = {
  Goodbye: { en: 'Goodbye', de: 'Tschüss', fr: 'Au revoir' },
};
// A key added on each side of a merge: that is what makes the catalogs conflict in the first place.
const alpha = { Alpha: { en: 'Alpha', de: 'Alpha-de', fr: 'Alpha-fr' } };
const beta = { Beta: { en: 'Beta', de: 'Beta-de', fr: 'Beta-fr' } };

afterAll(() => {
  tempRoots.forEach((root) => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
});

describe('locale-packs check', () => {
  it('passes on the repository catalogs', () => {
    expect(tool.checkPacks(tool.pathsFor(REPO_ROOT))).toEqual([]);
  });

  it('passes on a consistent set and rejects an unknown --against ref', () => {
    const root = createRepo();
    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([]);
    expect(run(root, 'check', '--against', 'main').code).toBe(0);
    const unknown = run(root, 'check', '--against', 'no-such-ref');
    expect(unknown.code).toBe(1);
    expect(unknown.err).toMatch(/Unknown git ref/);
  });

  it('reports missing keys, extra keys and changed placeholders', () => {
    const root = createRepo();
    const pack = readJson(root, 'locale-packs/fr.json');
    delete pack.messages.Hello;
    pack.messages.Surplus = 'Surplus';
    pack.messages['Count: {{count}}'] = 'Nombre : {{total}}';
    writeJson(root, 'locale-packs/fr.json', pack);
    tool.syncManifest(tool.pathsFor(root));

    const problems = tool.checkPacks(tool.pathsFor(root));
    expect(problems).toEqual([
      expect.stringContaining('locale-packs/fr.json is missing 1 keys: "Hello"'),
      expect.stringContaining(
        'locale-packs/fr.json has 1 keys that neither en.json nor retired-keys.json lists: "Surplus"'
      ),
      expect.stringContaining('changes the {{placeholders}} of: "Count: {{count}}"'),
    ]);
  });

  it('accepts retired keys in the packs and wants every pack to carry them', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);
    withRetiredKey(root);
    expect(tool.checkPacks(paths)).toEqual([]);

    const pack = readJson(root, 'locale-packs/fr.json');
    delete pack.messages.Old;
    writeJson(root, 'locale-packs/fr.json', pack);
    tool.syncManifest(paths);
    expect(tool.checkPacks(paths)).toEqual([
      expect.stringContaining(
        'locale-packs/fr.json is missing 1 retired keys that older apps still use: "Old"'
      ),
    ]);
  });

  it('keeps retired keys out of the bundled catalogs and compares them without the retired keys', () => {
    const root = createRepo();
    withRetiredKey(root);
    const german = readJson(root, 'locales/de.json');
    german.Old = 'Alt';
    writeJson(root, 'locales/de.json', german);
    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([
      'locales/de.json has 1 keys en.json lacks: "Old"',
      'locales/de.json differs from locale-packs/de.json',
    ]);
  });

  it('reports a retired key that en.json still has and entries without a version or reason', () => {
    const root = createRepo();
    writeJson(root, 'locale-packs/retired-keys.json', {
      Hello: { retiredIn: '4.0.0', reason: 'Still current' },
      NoVersion: { retiredIn: '4', reason: 'Bad version' },
      NoReason: { retiredIn: '4.0.0', reason: ' ' },
      BlankEnglish: { retiredIn: '4.0.0', reason: 'Blank en', en: '' },
      Broken: 'text',
    });
    for (const locale of ['de', 'fr']) {
      const pack = readJson(root, `locale-packs/${locale}.json`);
      Object.assign(pack.messages, {
        NoVersion: 'x',
        NoReason: 'x',
        BlankEnglish: 'x',
        Broken: 'x',
      });
      writeJson(root, `locale-packs/${locale}.json`, pack);
    }
    tool.syncManifest(tool.pathsFor(root));

    const problems = tool.checkPacks(tool.pathsFor(root));
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining(
          'retired-keys.json needs an object of {retiredIn, reason} for: "Broken"'
        ),
        expect.stringContaining(
          'retired-keys.json needs retiredIn as major.minor.patch for: "NoVersion"'
        ),
        expect.stringContaining('retired-keys.json needs a reason for: "NoReason"'),
        expect.stringContaining('retired-keys.json has blank en text for: "BlankEnglish"'),
        expect.stringContaining('retired-keys.json lists keys en.json still has: "Hello"'),
      ])
    );
    // The key that is current is required once, as a current key, not again as a retired one.
    expect(problems.filter((problem) => /is missing/.test(problem))).toEqual([]);
  });

  it('checks the placeholders of a retired translation against the English text it had', () => {
    const root = createRepo();
    writeJson(root, 'locale-packs/retired-keys.json', {
      'Old: {{count}}': { retiredIn: '2.0.0', reason: 'Reworded' },
      Name: { retiredIn: '2.0.0', reason: 'Reworded', en: 'Name for {{user}}' },
    });
    for (const [locale, name] of [
      ['de', 'Name für {{user}}'],
      ['fr', 'Nom'],
    ]) {
      const pack = readJson(root, `locale-packs/${locale}.json`);
      pack.messages['Old: {{count}}'] = 'Alt: {{count}}';
      pack.messages.Name = name;
      writeJson(root, `locale-packs/${locale}.json`, pack);
    }
    tool.syncManifest(tool.pathsFor(root));

    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([
      'locale-packs/fr.json changes the {{placeholders}} of: "Name"',
    ]);
  });

  it('treats a missing retired-keys.json as an empty list', () => {
    const root = createRepo();
    fs.rmSync(path.join(root, 'locale-packs/retired-keys.json'));
    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([]);
  });

  it('reports empty and whitespace-only values in a pack and in a bundled catalog', () => {
    const root = createRepo();
    const french = readJson(root, 'locale-packs/fr.json');
    french.messages.Hello = '';
    french.messages['Count: {{count}}'] = ' \t\n';
    writeJson(root, 'locale-packs/fr.json', french);
    const german = readJson(root, 'locale-packs/de.json');
    german.messages.Hello = '   ';
    writeJson(root, 'locale-packs/de.json', german);
    writeJson(root, 'locales/de.json', german.messages);
    tool.syncManifest(tool.pathsFor(root));

    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([
      'locale-packs/de.json has blank text for: "Hello"',
      'locale-packs/fr.json has blank text for: "Hello", "Count: {{count}}"',
      'locales/de.json has blank text for: "Hello"',
    ]);
    expect(run(root, 'check').code).toBe(1);
  });

  it('reports a stale hash, a version the manifest does not know and an unlisted pack', () => {
    const root = createRepo();
    const fr = readJson(root, 'locale-packs/fr.json');
    fr.version = '1.0.1';
    writeJson(root, 'locale-packs/fr.json', fr);
    const de = readJson(root, 'locale-packs/de.json');
    de.notes = 'edited without refreshing the manifest';
    writeJson(root, 'locale-packs/de.json', de);
    writeJson(root, 'locale-packs/es.json', { ...fr, locale: 'es' });

    const problems = tool.checkPacks(tool.pathsFor(root));
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.stringContaining('manifest.json lists fr at 1.0.0, but the pack says 1.0.1'),
        expect.stringContaining('stale sha256 for fr'),
        expect.stringContaining('stale sha256 for de'),
        expect.stringContaining('locale-packs/es.json is not listed in manifest.json'),
      ])
    );
  });

  it('reports a bundled catalog that drifted from its pack', () => {
    const root = createRepo();
    const german = readJson(root, 'locales/de.json');
    german.Hello = 'Servus';
    writeJson(root, 'locales/de.json', german);
    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([
      'locales/de.json differs from locale-packs/de.json',
    ]);
  });

  it('with --against asks for a version bump on changed content', () => {
    const root = createRepo();
    const french = readJson(root, 'locale-packs/fr.json');
    french.messages.Hello = 'Salut';
    writeJson(root, 'locale-packs/fr.json', french);
    tool.syncManifest(tool.pathsFor(root));

    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([]);
    expect(tool.checkPacks(tool.pathsFor(root), { against: 'main' })).toEqual([
      expect.stringContaining(
        'locale-packs/fr.json changed since main but its version is still 1.0.0'
      ),
    ]);
    tool.bumpPacks(tool.pathsFor(root), { against: 'main' });
    expect(tool.checkPacks(tool.pathsFor(root), { against: 'main' })).toEqual([]);
  });
});

describe('locale-packs add', () => {
  it('adds a new key to English, every pack and the bundled catalog, at the end', () => {
    const root = createRepo();
    const { added, updated } = tool.addStrings(tool.pathsFor(root), newString);

    expect(added).toEqual(['Goodbye']);
    expect(updated).toEqual([]);
    expect(Object.keys(readJson(root, 'locales/en.json')).pop()).toBe('Goodbye');
    expect(readJson(root, 'locales/de.json').Goodbye).toBe('Tschüss');
    expect(readJson(root, 'locale-packs/de.json').messages.Goodbye).toBe('Tschüss');
    expect(readJson(root, 'locale-packs/fr.json').messages.Goodbye).toBe('Au revoir');
    // The files stay in the format the manifest hashes, with non-ASCII text unescaped.
    expect(fs.readFileSync(path.join(root, 'locales/de.json'), 'utf8')).toContain('Tschüss');
    expect(fs.readFileSync(path.join(root, 'locales/de.json'), 'utf8').endsWith('}\n')).toBe(true);
  });

  it('updates only the locales named for an existing key', () => {
    const root = createRepo();
    const { added, updated } = tool.addStrings(tool.pathsFor(root), { Hello: { fr: 'Salut' } });

    expect(added).toEqual([]);
    expect(updated).toEqual(['Hello']);
    expect(readJson(root, 'locale-packs/fr.json').messages.Hello).toBe('Salut');
    expect(readJson(root, 'locale-packs/de.json').messages.Hello).toBe('Hallo');
    expect(Object.keys(readJson(root, 'locale-packs/fr.json').messages)[0]).toBe('Hello');
  });

  it('refuses a new key without every language and writes nothing', () => {
    const root = createRepo();
    const before = fs.readFileSync(path.join(root, 'locales/en.json'), 'utf8');
    expect(() =>
      tool.addStrings(tool.pathsFor(root), {
        Goodbye: { en: 'Goodbye', de: 'Tschüss' },
        Later: { en: 'Later', de: 'Später', fr: 'Plus tard' },
      })
    ).toThrow(/"Goodbye": missing fr/);
    expect(fs.readFileSync(path.join(root, 'locales/en.json'), 'utf8')).toBe(before);
    expect(readJson(root, 'locale-packs/de.json').messages).not.toHaveProperty('Later');
  });

  it('refuses an empty or whitespace-only text for an existing key and writes nothing', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);
    const files = ['locales/en.json', 'locales/de.json', 'locale-packs/fr.json'];
    const before = files.map((file) => fs.readFileSync(path.join(root, file), 'utf8'));

    for (const blank of ['', '   ', '\n\t']) {
      expect(() =>
        tool.addStrings(paths, {
          'Count: {{count}}': { de: 'Anzahl: {{count}}' },
          Hello: { fr: blank },
        })
      ).toThrow(/"Hello": blank or non-text value for fr/);
    }
    expect(() => tool.addStrings(paths, { Hello: { en: ' ' } })).toThrow(/blank .* for en/);
    expect(() => tool.addStrings(paths, { Hello: { fr: null } })).toThrow(/blank .* for fr/);
    expect(() => tool.addStrings(paths, { Hello: { fr: 42 } })).toThrow(/blank .* for fr/);

    expect(files.map((file) => fs.readFileSync(path.join(root, file), 'utf8'))).toEqual(before);
    expect(tool.checkPacks(paths)).toEqual([]);
  });

  it('refuses an empty or whitespace-only text for a new key and writes nothing', () => {
    const root = createRepo();
    const before = fs.readFileSync(path.join(root, 'locale-packs/fr.json'), 'utf8');
    expect(() =>
      tool.addStrings(tool.pathsFor(root), {
        Goodbye: { en: 'Goodbye', de: '   ', fr: '' },
      })
    ).toThrow(/"Goodbye": blank or non-text value for de, fr/);
    expect(fs.readFileSync(path.join(root, 'locale-packs/fr.json'), 'utf8')).toBe(before);
  });

  it('reports a blank text once, not also as a changed placeholder', () => {
    const root = createRepo();
    expect(() =>
      tool.addStrings(tool.pathsFor(root), { 'Count: {{count}}': { fr: '', de: '  ' } })
    ).toThrow(/^Nothing written:\n- "Count: \{\{count\}\}": blank or non-text value for de, fr$/);
  });

  it('refuses translations that change the {{placeholders}} and unknown locales', () => {
    const root = createRepo();
    expect(() =>
      tool.addStrings(tool.pathsFor(root), {
        'Left: {{count}}': { en: 'Left: {{count}}', de: 'Übrig', fr: 'Reste : {{count}}' },
      })
    ).toThrow(/de changes the \{\{placeholders\}\}/);
    expect(() => tool.addStrings(tool.pathsFor(root), { Hello: { xx: 'Hallo' } })).toThrow(
      /unknown locale xx/
    );
  });

  it('takes a retired key off the retired list when it is added again', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);
    tool.removeStrings(paths, ['Hello'], { retiredIn: '2.0.0', reason: 'Gone for now' });
    expect(readJson(root, 'locale-packs/retired-keys.json')).toHaveProperty('Hello');

    const { added, revived } = tool.addStrings(paths, {
      Hello: { en: 'Hello', de: 'Hallo!', fr: 'Salut' },
    });
    expect(added).toEqual(['Hello']);
    expect(revived).toEqual(['Hello']);
    expect(readJson(root, 'locale-packs/retired-keys.json')).toEqual({});
    expect(readJson(root, 'locales/en.json')).toHaveProperty('Hello');
    expect(readJson(root, 'locales/de.json').Hello).toBe('Hallo!');
    expect(readJson(root, 'locale-packs/de.json').messages.Hello).toBe('Hallo!');
    expect(readJson(root, 'locale-packs/fr.json').messages.Hello).toBe('Salut');
    tool.bumpPacks(paths);
    expect(tool.checkPacks(paths)).toEqual([]);
  });

  it('keeps a retired key retired when its entry is refused', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);
    tool.removeStrings(paths, ['Hello'], { retiredIn: '2.0.0', reason: 'Gone for now' });
    const retired = fs.readFileSync(path.join(root, 'locale-packs/retired-keys.json'), 'utf8');

    // A retired key is not in en.json, so it needs the full entry like any new key.
    expect(() => tool.addStrings(paths, { Hello: { de: 'Hallo!' } })).toThrow(
      /"Hello": missing en, fr/
    );
    expect(fs.readFileSync(path.join(root, 'locale-packs/retired-keys.json'), 'utf8')).toBe(
      retired
    );
    expect(readJson(root, 'locales/en.json')).not.toHaveProperty('Hello');
  });

  it('is available as a command that reads a file', () => {
    const root = createRepo();
    writeJson(root, 'strings.json', newString);
    const result = run(root, 'add', path.join(root, 'strings.json'));
    expect(result.code).toBe(0);
    expect(result.out).toContain('Added 1 keys, updated 0');
    expect(run(root, 'check').code).toBe(1);
    expect(run(root, 'manifest').code).toBe(0);
    expect(run(root, 'check').code).toBe(0);
  });
});

describe('locale-packs remove', () => {
  const retire = { retiredIn: '4.0.0', reason: 'Replaced by something else' };

  it('retires a key: gone from the app catalogs, kept with its translations in every pack', () => {
    const root = createRepo();
    const packsBefore = ['de', 'fr'].map((locale) =>
      fs.readFileSync(path.join(root, `locale-packs/${locale}.json`), 'utf8')
    );

    const result = tool.removeStrings(tool.pathsFor(root), ['Hello'], retire);

    expect(result).toEqual({ retired: ['Hello'], purged: [] });
    expect(readJson(root, 'locales/en.json')).not.toHaveProperty('Hello');
    expect(readJson(root, 'locales/de.json')).not.toHaveProperty('Hello');
    expect(readJson(root, 'locale-packs/retired-keys.json')).toEqual({ Hello: retire });
    // The packs are untouched, so no pack needs a new version for a retirement alone.
    expect(
      ['de', 'fr'].map((locale) =>
        fs.readFileSync(path.join(root, `locale-packs/${locale}.json`), 'utf8')
      )
    ).toEqual(packsBefore);
    expect(readJson(root, 'locale-packs/fr.json').messages.Hello).toBe('Bonjour');
    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([]);
    expect(tool.bumpPacks(tool.pathsFor(root))).toEqual([]);
  });

  it('records the English text only when it differs from the key', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);
    tool.addStrings(paths, {
      'State: on': { en: 'on', de: 'an', fr: 'allumé' },
      'Left: {{count}}': { en: 'Left: {{count}}', de: 'Übrig: {{count}}', fr: 'Reste : {{count}}' },
    });
    tool.removeStrings(paths, ['State: on', 'Left: {{count}}'], retire);

    expect(readJson(root, 'locale-packs/retired-keys.json')).toEqual({
      'State: on': { ...retire, en: 'on' },
      'Left: {{count}}': retire,
    });
  });

  it('refuses to retire without a version and a reason, an unknown key or a retired key', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);
    const files = ['locales/en.json', 'locales/de.json', 'locale-packs/retired-keys.json'];
    const before = files.map((file) => fs.readFileSync(path.join(root, file), 'utf8'));

    expect(() => tool.removeStrings(paths, ['Hello'])).toThrow(/needs --in <version>/);
    expect(() => tool.removeStrings(paths, ['Hello'], { retiredIn: '4', reason: 'x' })).toThrow(
      /needs --in <version>/
    );
    expect(() => tool.removeStrings(paths, ['Hello'], { retiredIn: '4.0.0' })).toThrow(
      /needs --reason/
    );
    expect(() => tool.removeStrings(paths, ['Hello', 'Nope'], retire)).toThrow(
      /Not in en.json: "Nope"/
    );
    expect(files.map((file) => fs.readFileSync(path.join(root, file), 'utf8'))).toEqual(before);

    tool.removeStrings(paths, ['Hello'], retire);
    expect(() => tool.removeStrings(paths, ['Hello'], retire)).toThrow(
      /Already retired \(use --purge to delete\): "Hello"/
    );
  });

  it('purges a key that never shipped: deleted everywhere and not retired', () => {
    const root = createRepo();
    const result = tool.removeStrings(tool.pathsFor(root), ['Hello'], { purge: true });

    expect(result).toEqual({ retired: [], purged: ['Hello'] });
    expect(readJson(root, 'locales/en.json')).not.toHaveProperty('Hello');
    expect(readJson(root, 'locales/de.json')).not.toHaveProperty('Hello');
    expect(readJson(root, 'locale-packs/fr.json').messages).not.toHaveProperty('Hello');
    expect(readJson(root, 'locale-packs/retired-keys.json')).toEqual({});
    expect(() => tool.removeStrings(tool.pathsFor(root), ['Nope'], { purge: true })).toThrow(
      /Not in en.json or retired-keys.json: "Nope"/
    );
    // Without a retired list there is nothing to write one for.
    fs.rmSync(path.join(root, 'locale-packs/retired-keys.json'));
    tool.removeStrings(tool.pathsFor(root), ['Count: {{count}}'], { purge: true });
    expect(fs.existsSync(path.join(root, 'locale-packs/retired-keys.json'))).toBe(false);
  });

  it('purges a retired key only once minAppVersion has passed the release that retired it', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);
    tool.removeStrings(paths, ['Hello'], retire);

    expect(() => tool.removeStrings(paths, ['Hello'], { purge: true })).toThrow(
      /Cannot purge "Hello": apps from 3\.4\.1 on can still install a pack/
    );
    expect(readJson(root, 'locale-packs/fr.json').messages).toHaveProperty('Hello');
    expect(readJson(root, 'locale-packs/retired-keys.json')).toHaveProperty('Hello');

    // The manifest alone is not enough: a pack that still says 3.4.1 can be installed from it.
    const manifest = readJson(root, 'locale-packs/manifest.json');
    manifest.packs.forEach((entry) => {
      entry.minAppVersion = '4.0.0';
    });
    writeJson(root, 'locale-packs/manifest.json', manifest);
    expect(() => tool.removeStrings(paths, ['Hello'], { purge: true })).toThrow(/Cannot purge/);

    for (const locale of ['de', 'fr']) {
      const pack = readJson(root, `locale-packs/${locale}.json`);
      pack.minAppVersion = '4.0.0';
      writeJson(root, `locale-packs/${locale}.json`, pack);
    }
    tool.removeStrings(paths, ['Hello'], { purge: true });
    expect(readJson(root, 'locale-packs/fr.json').messages).not.toHaveProperty('Hello');
    expect(readJson(root, 'locale-packs/de.json').messages).not.toHaveProperty('Hello');
    expect(readJson(root, 'locale-packs/retired-keys.json')).toEqual({});
    tool.bumpPacks(paths);
    expect(tool.checkPacks(paths)).toEqual([]);
  });

  it('is available as a command with --in, --reason and --purge', () => {
    const root = createRepo();
    const retired = run(root, 'remove', '--in', '4.0.0', '--reason', 'Reworded', 'Hello');
    expect(retired.code).toBe(0);
    expect(retired.out).toContain('Retired 1 keys');
    expect(readJson(root, 'locale-packs/retired-keys.json')).toEqual({
      Hello: { retiredIn: '4.0.0', reason: 'Reworded' },
    });
    expect(run(root, 'check').code).toBe(0);

    expect(run(root, 'remove', 'Count: {{count}}').err).toMatch(/needs --in <version>/);
    const both = run(root, 'remove', '--purge', '--reason', 'x', 'Hello');
    expect(both.code).toBe(1);
    expect(both.err).toMatch(/--purge deletes keys outright/);
    expect(run(root, 'remove', '--purge', 'Hello').err).toMatch(/Cannot purge "Hello"/);
    expect(run(root, 'remove', '--purge', 'Count: {{count}}').out).toContain('Purged 1 keys');
  });
});

describe('locale-packs bump and manifest', () => {
  it('bumps only the packs whose content changed, once, and refreshes the manifest', () => {
    const root = createRepo();
    const french = readJson(root, 'locale-packs/fr.json');
    french.messages.Hello = 'Salut';
    writeJson(root, 'locale-packs/fr.json', french);

    expect(tool.bumpPacks(tool.pathsFor(root))).toEqual([
      { locale: 'fr', from: '1.0.0', to: '1.0.1' },
    ]);
    expect(tool.bumpPacks(tool.pathsFor(root))).toEqual([]);

    const manifest = readJson(root, 'locale-packs/manifest.json');
    expect(manifest.packs.find((entry) => entry.locale === 'fr').version).toBe('1.0.1');
    expect(manifest.packs.find((entry) => entry.locale === 'de').version).toBe('1.0.0');
    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([]);
  });

  it('bumps named packs unconditionally', () => {
    const root = createRepo();
    expect(tool.bumpPacks(tool.pathsFor(root), { locales: ['de'] })).toEqual([
      { locale: 'de', from: '1.0.0', to: '1.0.1' },
    ]);
    expect(() => tool.bumpPacks(tool.pathsFor(root), { locales: ['xx'] })).toThrow(
      /No pack for: xx/
    );
    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([]);
  });

  it('recomputes the manifest hash from the exact file bytes', () => {
    const root = createRepo();
    const de = readJson(root, 'locale-packs/de.json');
    de.notes = 'changed';
    writeJson(root, 'locale-packs/de.json', de);

    expect(tool.syncManifest(tool.pathsFor(root))).toEqual(['de']);
    expect(tool.syncManifest(tool.pathsFor(root))).toEqual([]);
    expect(run(root, 'manifest').out).toBe('Manifest is current.');
  });
});

// The first-run wizard offers a system language before its pack is downloaded, so the one sentence
// and the button it needs travel in the manifest, in that language.
describe('locale-packs manifest: the first-run offer', () => {
  const OFFER = 'HA Desktop Widget is available in {{language}}.';

  function createRepoWithOffer() {
    const root = createRepo();
    const english = readJson(root, 'locales/en.json');
    writeJson(root, 'locales/en.json', { ...english, [OFFER]: OFFER, Download: 'Download' });
    const texts = {
      de: ['HA Desktop Widget ist auf {{language}} verfügbar.', 'Herunterladen', 'Deutsch'],
      fr: ['HA Desktop Widget est disponible en {{language}}.', 'Télécharger', 'Français'],
    };
    for (const [locale, [offer, download, name]] of Object.entries(texts)) {
      const pack = readJson(root, `locale-packs/${locale}.json`);
      pack.messages = { ...pack.messages, [OFFER]: offer, Download: download };
      writeJson(root, `locale-packs/${locale}.json`, pack);
      const manifest = readJson(root, 'locale-packs/manifest.json');
      manifest.packs.find((entry) => entry.locale === locale).displayName = name;
      writeJson(root, 'locale-packs/manifest.json', manifest);
    }
    const german = readJson(root, 'locales/de.json');
    writeJson(root, 'locales/de.json', { ...german, [OFFER]: texts.de[0], Download: texts.de[1] });
    return root;
  }
  const entryFor = (root, locale) =>
    readJson(root, 'locale-packs/manifest.json').packs.find((entry) => entry.locale === locale);

  it('writes the sentence, with the language named in its own words, and the button', () => {
    const root = createRepoWithOffer();

    expect(tool.syncManifest(tool.pathsFor(root)).sort()).toEqual(['de', 'fr']);

    expect(entryFor(root, 'de').offer).toEqual({
      text: 'HA Desktop Widget ist auf Deutsch verfügbar.',
      action: 'Herunterladen',
    });
    // French lists the language as "Français" and writes it small inside a sentence.
    expect(entryFor(root, 'fr').offer).toEqual({
      text: 'HA Desktop Widget est disponible en français.',
      action: 'Télécharger',
    });
    expect(tool.syncManifest(tool.pathsFor(root))).toEqual([]);
    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([]);
  });

  it('is reported by check when the pack rewords it and the manifest was not refreshed', () => {
    const root = createRepoWithOffer();
    tool.syncManifest(tool.pathsFor(root));
    const manifest = readJson(root, 'locale-packs/manifest.json');
    manifest.packs.find((entry) => entry.locale === 'fr').offer.action = 'Obtenir';
    writeJson(root, 'locale-packs/manifest.json', manifest);

    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([
      'manifest.json has a stale first-run offer for fr (run "manifest")',
    ]);

    tool.syncManifest(tool.pathsFor(root));
    expect(entryFor(root, 'fr').offer.action).toBe('Télécharger');
  });

  it('is left out for a pack that has not translated it', () => {
    const root = createRepo();

    expect(entryFor(root, 'de')).not.toHaveProperty('offer');
    expect(tool.checkPacks(tool.pathsFor(root))).toEqual([]);
  });

  it('is in the repository manifest for every language', () => {
    const { packs } = readJson(REPO_ROOT, 'locale-packs/manifest.json');

    for (const entry of packs) {
      // Named in its own words; Spanish and French write the name small inside a sentence.
      expect(entry.offer.text.toLowerCase()).toContain(entry.displayName.toLowerCase());
      expect(entry.offer.text).not.toMatch(/\{\{/);
      expect(entry.offer.action).not.toBe('Download');
    }
    expect(packs.find((entry) => entry.locale === 'ar').offer).toEqual({
      text: 'HA Desktop Widget متوفر باللغة العربية.',
      action: 'تنزيل',
    });
  });
});

describe('locale-packs merge recipe', () => {
  it('keeps both sides keys after a conflicting merge', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);

    git(root, 'checkout', '-q', '-b', 'feature');
    tool.addStrings(paths, { Alpha: { en: 'Alpha', de: 'Alpha-de', fr: 'Alpha-fr' } });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'feature adds Alpha');

    git(root, 'checkout', '-q', 'main');
    tool.addStrings(paths, { Beta: { en: 'Beta', de: 'Beta-de', fr: 'Beta-fr' } });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'main adds Beta');

    git(root, 'checkout', '-q', 'feature');
    expect(git(root, 'merge', 'main').status).not.toBe(0);

    const mine = path.join(root, 'mine.json');
    const base = git(root, 'merge-base', 'HEAD', 'MERGE_HEAD').stdout.trim();
    const exported = run(root, 'export', base);
    expect(exported.code).toBe(0);
    expect(Object.keys(JSON.parse(exported.out))).toEqual(['Alpha']);
    fs.writeFileSync(mine, exported.out);

    expect(git(root, 'checkout', 'MERGE_HEAD', '--', 'locales', 'locale-packs').status).toBe(0);
    expect(run(root, 'add', mine).code).toBe(0);
    expect(run(root, 'bump', '--against', 'MERGE_HEAD').out).toMatch(/de: 1\.0\.1 -> 1\.0\.2/);
    expect(run(root, 'check', '--against', 'MERGE_HEAD').code).toBe(0);

    const english = readJson(root, 'locales/en.json');
    expect(Object.keys(english)).toEqual(expect.arrayContaining(['Alpha', 'Beta']));
    expect(readJson(root, 'locale-packs/fr.json').messages.Alpha).toBe('Alpha-fr');
    expect(readJson(root, 'locale-packs/fr.json').messages.Beta).toBe('Beta-fr');
  });

  it('needs a remove step to carry over a key the branch deleted', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);

    git(root, 'checkout', '-q', '-b', 'feature');
    tool.removeStrings(paths, ['Hello'], { retiredIn: '2.0.0', reason: 'Feature drops Hello' });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'feature retires Hello');

    git(root, 'checkout', '-q', 'main');
    tool.addStrings(paths, { Beta: { en: 'Beta', de: 'Beta-de', fr: 'Beta-fr' } });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'main adds Beta');

    git(root, 'checkout', '-q', 'feature');
    expect(git(root, 'merge', 'main').status).not.toBe(0);

    const mine = path.join(root, 'mine.json');
    const base = git(root, 'merge-base', 'HEAD', 'MERGE_HEAD').stdout.trim();
    fs.writeFileSync(mine, run(root, 'export', base).out);
    expect(git(root, 'checkout', 'MERGE_HEAD', '--', 'locales', 'locale-packs').status).toBe(0);
    expect(run(root, 'add', mine).code).toBe(0);
    // The export has no way to say "deleted", so main's catalogs bring the key back.
    expect(readJson(root, 'locales/en.json')).toHaveProperty('Hello');

    // Retiring again brings the key back onto the retired list that main's catalogs overwrote.
    const removed = run(
      root,
      'remove',
      '--in',
      '2.0.0',
      '--reason',
      'Feature drops Hello',
      'Hello'
    );
    expect(removed.code).toBe(0);
    expect(run(root, 'bump', '--against', 'MERGE_HEAD').code).toBe(0);
    expect(run(root, 'check', '--against', 'MERGE_HEAD').code).toBe(0);
    expect(readJson(root, 'locales/en.json')).not.toHaveProperty('Hello');
    expect(readJson(root, 'locale-packs/fr.json').messages).toHaveProperty('Beta');
    // The translation stays for the older apps that still ask for it.
    expect(readJson(root, 'locale-packs/fr.json').messages.Hello).toBe('Bonjour');
    expect(readJson(root, 'locale-packs/retired-keys.json')).toHaveProperty('Hello');
  });
});

describe('locale-packs export', () => {
  it('lists only the languages that changed for an existing key and all of them for a new one', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);
    git(root, 'checkout', '-q', '-b', 'feature');
    tool.addStrings(paths, {
      Hello: { de: 'Hallo!' },
      Alpha: { en: 'Alpha', de: 'Alpha-de', fr: 'Alpha-fr' },
    });
    git(root, 'commit', '-q', '-am', 'feature');

    const exported = JSON.parse(run(root, 'export', 'main').out);
    expect(exported).toEqual({
      Hello: { de: 'Hallo!' },
      Alpha: { en: 'Alpha', de: 'Alpha-de', fr: 'Alpha-fr' },
    });
  });

  it('includes English when the English text changed', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);
    git(root, 'checkout', '-q', '-b', 'feature');
    tool.addStrings(paths, { Hello: { en: 'Hello there', fr: 'Bonjour à tous' } });
    git(root, 'commit', '-q', '-am', 'feature');

    expect(tool.exportStrings(paths, 'main')).toEqual({
      Hello: { en: 'Hello there', fr: 'Bonjour à tous' },
    });
  });
});

describe('locale-packs merge recipe, one key changed on both sides', () => {
  /** Runs the documented recipe on a repository whose merge stopped on conflicts. */
  function carryOver(root) {
    const mine = path.join(root, 'mine.json');
    const base = git(root, 'merge-base', 'HEAD', 'MERGE_HEAD').stdout.trim();
    const exported = run(root, 'export', base);
    expect(exported.code).toBe(0);
    fs.writeFileSync(mine, exported.out);
    expect(git(root, 'checkout', 'MERGE_HEAD', '--', 'locales', 'locale-packs').status).toBe(0);
    return { exported: JSON.parse(exported.out), add: run(root, 'add', mine) };
  }

  it('keeps the other branch newer translation of a language this branch left alone', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);

    git(root, 'checkout', '-q', '-b', 'feature');
    tool.addStrings(paths, { ...alpha, Hello: { de: 'Hallo zusammen' } });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'feature rewords Hello in German');

    git(root, 'checkout', '-q', 'main');
    tool.addStrings(paths, { ...beta, Hello: { fr: 'Salut' } });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'main rewords Hello in French');

    git(root, 'checkout', '-q', 'feature');
    expect(git(root, 'merge', 'main').status).not.toBe(0);

    const { exported, add } = carryOver(root);
    expect(exported).toEqual({ ...alpha, Hello: { de: 'Hallo zusammen' } });
    expect(add.code).toBe(0);
    expect(run(root, 'bump', '--against', 'MERGE_HEAD').out).toMatch(/de: 1\.0\.1 -> 1\.0\.2/);
    expect(run(root, 'check', '--against', 'MERGE_HEAD').code).toBe(0);

    expect(readJson(root, 'locale-packs/de.json').messages.Hello).toBe('Hallo zusammen');
    expect(readJson(root, 'locales/de.json').Hello).toBe('Hallo zusammen');
    expect(readJson(root, 'locale-packs/fr.json').messages.Hello).toBe('Salut');
    expect(readJson(root, 'locales/en.json').Hello).toBe('Hello');
    expect(readJson(root, 'locale-packs/fr.json').messages).toMatchObject({
      Alpha: 'Alpha-fr',
      Beta: 'Beta-fr',
    });
  });

  it('keeps the other branch rewording of the English text', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);

    git(root, 'checkout', '-q', '-b', 'feature');
    tool.addStrings(paths, { ...alpha, 'Count: {{count}}': { de: 'Anzahl insgesamt: {{count}}' } });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'feature rewords the German count');

    git(root, 'checkout', '-q', 'main');
    tool.addStrings(paths, { ...beta, 'Count: {{count}}': { en: 'Total: {{count}}' } });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'main rewords the English count');

    git(root, 'checkout', '-q', 'feature');
    expect(git(root, 'merge', 'main').status).not.toBe(0);

    const { exported, add } = carryOver(root);
    expect(exported).toEqual({
      ...alpha,
      'Count: {{count}}': { de: 'Anzahl insgesamt: {{count}}' },
    });
    expect(add.code).toBe(0);
    expect(readJson(root, 'locales/en.json')['Count: {{count}}']).toBe('Total: {{count}}');
    expect(readJson(root, 'locale-packs/de.json').messages['Count: {{count}}']).toBe(
      'Anzahl insgesamt: {{count}}'
    );
  });

  it('stops instead of bringing back a key the other branch deleted', () => {
    const root = createRepo();
    const paths = tool.pathsFor(root);

    git(root, 'checkout', '-q', '-b', 'feature');
    tool.addStrings(paths, { ...alpha, Hello: { de: 'Hallo zusammen' } });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'feature rewords Hello in German');

    git(root, 'checkout', '-q', 'main');
    tool.addStrings(paths, beta);
    tool.removeStrings(paths, ['Hello'], { retiredIn: '2.0.0', reason: 'Main drops Hello' });
    tool.bumpPacks(paths);
    git(root, 'commit', '-q', '-am', 'main retires Hello');

    git(root, 'checkout', '-q', 'feature');
    expect(git(root, 'merge', 'main').status).not.toBe(0);

    const { add } = carryOver(root);
    // Only the German text is in the export, which is not enough to recreate the key, and add
    // writes nothing when any entry is refused.
    expect(add.code).not.toBe(0);
    expect(add.err).toMatch(/"Hello": missing en, fr/);
    expect(readJson(root, 'locales/en.json')).not.toHaveProperty('Hello');
    expect(readJson(root, 'locales/en.json')).not.toHaveProperty('Alpha');
    // Main's retirement stands, so its translation is still there for the older apps.
    expect(readJson(root, 'locale-packs/de.json').messages.Hello).toBe('Hallo');
    expect(readJson(root, 'locale-packs/retired-keys.json')).toHaveProperty('Hello');
  });
});

describe('locale-packs command line', () => {
  it('prints usage for an unknown command and nothing for none', () => {
    const root = createRepo();
    expect(run(root, 'frobnicate').code).toBe(1);
    expect(run(root, 'frobnicate').err).toContain('Usage: node scripts/locale-packs.cjs');
    expect(run(root).code).toBe(0);
  });

  it('explains missing arguments', () => {
    const root = createRepo();
    expect(run(root, 'add').err).toMatch(/strings JSON file/);
    expect(run(root, 'remove').err).toMatch(/at least one key/);
    expect(run(root, 'remove', '--in').err).toMatch(/--in needs a value/);
    expect(run(root, 'export').err).toMatch(/base ref/);
    expect(run(root, 'check', '--against').err).toMatch(/--against needs a value/);
  });
});

describe('version helpers', () => {
  it('compares and bumps patch versions', () => {
    expect(tool.bumpPatch('1.2.46')).toBe('1.2.47');
    expect(tool.compareVersions('1.2.10', '1.2.9')).toBeGreaterThan(0);
    expect(tool.compareVersions('1.2.9', '1.3.0')).toBeLessThan(0);
    expect(tool.compareVersions('2.0.0', '2.0.0')).toBe(0);
    expect(tool.placeholderNames('{{ b }} and {{a}} and {{b}}')).toEqual(['a', 'b', 'b']);
  });
});
