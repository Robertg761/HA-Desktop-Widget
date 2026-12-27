// Publish only the standalone phone page and its translations. Never upload
// the desktop source tree, profile, fixtures, user settings or test keys.
const fs = require('node:fs');
const path = require('node:path');
const prompts = require('../../src/home-scan/phone-text.json');

function scannerAssets() {
  const root = path.resolve(__dirname, '..', '..');
  const folder = path.join(root, 'src', 'home-scan');
  const locales = { en: prompts };
  for (const language of ['ar', 'de', 'es', 'fr', 'hi', 'zh']) {
    const { messages } = JSON.parse(
      fs.readFileSync(path.join(root, 'locale-packs', language + '.json'), 'utf8')
    );
    locales[language] = Object.fromEntries(
      Object.entries(prompts).map(([id, key]) => {
        if (!messages[key]) throw new Error('Missing ' + language + ' translation for ' + key);
        return [id, messages[key]];
      })
    );
  }
  const assets = { '/strings': ['application/json', JSON.stringify({ direct: true, locales })] };
  for (const name of [
    'phone.html',
    'phone.css',
    'phone.js',
    'quality.js',
    'geometry.js',
    'peer.js',
    'transfer.js',
  ]) {
    const type = name.endsWith('.js')
      ? 'text/javascript'
      : name.endsWith('.css')
        ? 'text/css'
        : 'text/html';
    assets[name === 'phone.html' ? '/' : '/' + name] = [
      type,
      fs.readFileSync(path.join(folder, name), 'utf8'),
    ];
  }
  return assets;
}

if (require.main === module) {
  const out = path.resolve(__dirname, '../../services/home-scan/.generated');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'phone.json'), JSON.stringify(scannerAssets()));
}
module.exports = { scannerAssets };
