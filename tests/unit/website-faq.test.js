/** @jest-environment node */
const fs = require('fs');
const path = require('path');

// The FAQ says each answer three times: in the page, in the list of questions at its top, and in
// the structured data a search engine reads. A question changed in one of them and not the others
// shows a visitor one thing and a search result another.
describe('the FAQ page', () => {
  const page = fs.readFileSync(path.resolve(__dirname, '../../website/faq.html'), 'utf8');
  const main = page.slice(page.indexOf('<main'), page.indexOf('</main>'));
  const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
  const text = (html) =>
    html
      .replace(/<\/li>/g, ' </li>')
      .replace(/<[^>]+>/g, '')
      .replace(/&(amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity])
      .replace(/\s+/g, ' ')
      .trim();
  // Each question with its answer, as a visitor reads them.
  const entries = [
    ...main.matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2 |<p>Ready to try it)/g),
  ].map(([, id, question, answer]) => ({
    id,
    question: text(question),
    answer,
    said: text(answer),
  }));
  const entry = (id) => entries.find((one) => one.id === id);
  const links = (id) => [...entry(id).answer.matchAll(/<a href="([^"]+)"/g)].map((link) => link[1]);
  const REPO = 'https://github.com/Robertg761/HA-Desktop-Widget';

  it('lists every question at its top, in the order of the page', () => {
    const index = page.slice(
      page.indexOf('<nav class="faq-index"'),
      page.indexOf('</nav>', page.indexOf('<nav class="faq-index"'))
    );
    const listed = [...index.matchAll(/<li><a href="#([^"]+)">([\s\S]*?)<\/a><\/li>/g)].map(
      ([, id, question]) => [id, text(question)]
    );
    expect(listed).toEqual(entries.map(({ id, question }) => [id, question]));
    expect(new Set(entries.map(({ id }) => id)).size).toBe(entries.length);
  });

  it('gives search engines the questions and answers the page shows, word for word', () => {
    const data = JSON.parse(
      page.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]
    );
    expect(data['@type']).toBe('FAQPage');
    // "Something else?" sends a visitor to the issues page: it is not a question with an answer.
    const answered = entries.filter(({ id }) => id !== 'help');
    expect(answered.length).toBeGreaterThan(10);
    expect(data.mainEntity).toEqual(
      answered.map(({ question, said }) => ({
        '@type': 'Question',
        name: question,
        acceptedAnswer: { '@type': 'Answer', text: said },
      }))
    );
  });

  // The warning a Mac shows changed with macOS 15, and so did the way past it: Control-click, then
  // Open, no longer works there for an app that is not notarized.
  it('quotes the warning macOS shows, with the steps for each version', () => {
    const { question, said } = entry('macos-blocked');
    expect(question).toBe(
      'macOS says “Apple could not verify…” and will not open the app. What do I do?'
    );
    expect(said).toContain(
      'macOS 15 or later: the warning reads “Apple could not verify “HA Desktop Widget” is free of malware that may harm your Mac or compromise your privacy.” Choose Done, then open System Settings → Privacy & Security, scroll down, choose Open Anyway and confirm with your password or Touch ID.'
    );
    expect(said).toContain(
      'macOS 13 or 14: Control-click the app and choose Open, then Open again on the warning.'
    );
    expect(page).not.toMatch(/cannot verify the developer/);
  });

  it('gets a Windows download past Edge and SmartScreen, and is honest about Smart App Control', () => {
    const { question, said } = entry('windows-blocked');
    expect(question).toBe('Windows blocks the download or the first run. What do I do?');
    expect(said).toContain(
      "if the download says the file “isn't commonly downloaded”, open the … (More actions) menu beside it and choose Keep, then Show more and Keep anyway."
    );
    expect(said).toContain(
      'SmartScreen may say “Windows protected your PC”: click More info, then Run anyway.'
    );
    // There is no button past Smart App Control, and turning it off may be for good.
    expect(said).toMatch(
      /If Smart App Control is on, .* there is no such button\. It blocks an unsigned app it does not know, .* turned off under Windows Security → App & browser control\. Windows may not let you turn it back on without resetting the PC/
    );
  });

  it('says how to check a download against the hashes of its release', () => {
    const { said } = entry('verify');
    expect(said).toContain('Each release from 4.2.1 on has a SHA256SUMS file');
    expect(said).toContain('Linux: sha256sum followed by the file name.');
    expect(said).toContain('macOS: shasum -a 256 followed by the file name.');
    expect(said).toContain('Windows: in PowerShell, Get-FileHash followed by the file name.');
    expect(links('verify')).toEqual([`${REPO}/releases/latest`]);
  });

  it('covers the Linux packages: the names to remove, the indicator library, and the Arch build', () => {
    const { said } = entry('linux-packages');
    // The package is not named as the app is, so its name is not one to guess.
    const packageName = require('../../package.json').name;
    expect(packageName).toBe('home-assistant-widget');
    expect(said).toContain(`sudo apt remove ${packageName} removes it`);
    expect(said).toContain(`your settings stay in ~/.config/${packageName}`);
    // The tray library under both of its names, as the .deb recommends it.
    const builder = fs.readFileSync(path.resolve(__dirname, '../../electron-builder.yml'), 'utf8');
    expect(builder).toContain('- libayatana-appindicator3-1 | libappindicator3-1');
    expect(said).toContain(
      'The .deb recommends the indicator library under both of its names, libayatana-appindicator3-1 on current Ubuntu and Debian, or the older libappindicator3-1, so apt finds it on either.'
    );
    // The widget draws its tray icon without that library; what GNOME lacks is a place to show it.
    expect(said).not.toMatch(/tray icon needs an? \S*indicator library/);
    expect(said).toContain('On GNOME the tray icon also needs an AppIndicator extension.');
    expect(said).toContain('deleting the file removes it');
    const arch = fs.readFileSync(
      path.resolve(__dirname, '../../packaging/arch/PKGBUILD.in'),
      'utf8'
    );
    expect(arch).toMatch(/^pkgname=ha-desktop-widget-bin$/m);
    expect(said).toContain('sudo pacman -R ha-desktop-widget-bin removes the package');
    expect(said).toContain(
      'each stable release has a PKGBUILD: save it in an empty folder and run makepkg -si there.'
    );
    expect(said).toContain('the tar.gz of the same release');
    expect(links('linux-packages')).toEqual([
      `${REPO}/releases/latest/download/PKGBUILD`,
      `${REPO}/releases/latest`,
      `${REPO}/blob/main/docs/omarchy.md`,
    ]);
    expect(fs.existsSync(path.resolve(__dirname, '../../docs/omarchy.md'))).toBe(true);
  });

  it('tells the owner of an older AppImage which FUSE library it needs', () => {
    const { said } = entry('linux-appimage');
    expect(said).toContain(
      'An AppImage of version 4.2.1 or earlier also needs the FUSE 2 library, which current Ubuntu does not install: run sudo apt install libfuse2t64 on Ubuntu 24.04 and later, or sudo apt install libfuse2 on earlier ones. Later versions start without it.'
    );
  });

  it('names the .deb before the AppImage, as the download page does', () => {
    expect(entry('platforms').said).toContain(
      'Linux: 64-bit desktops, as a .deb package or an AppImage; from version 4.2.2 also as an .rpm, and for 64-bit ARM computers. Arch and Omarchy users can build a pacman package.'
    );
  });
});

describe('the first launch on the Mac page', () => {
  const page = fs.readFileSync(path.resolve(__dirname, '../../website/mac.html'), 'utf8');

  it('has the steps for each macOS', () => {
    expect(page).toContain(
      'On <b>macOS 15 or later</b>, open the app once and choose <b>Done</b> on the warning, then open <b>System Settings → Privacy &amp; Security</b>, scroll down, choose <b>Open Anyway</b> and confirm with your password or Touch ID. On <b>macOS 13 or 14</b>, Control-click the app and choose <b>Open</b>.'
    );
    // Nowhere does it still send every Mac to Control-click.
    expect(page).not.toMatch(/notarized by Apple yet\. Control-click/);
  });
});
