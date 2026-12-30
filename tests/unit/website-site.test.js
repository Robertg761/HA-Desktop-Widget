/**
 * @jest-environment jsdom
 */

// website/site.js runs on every page of the live site. The site deploys when main changes, which is
// before 4.0.0 is published, so what it shows has to be right before and after that release: the
// version comes from GitHub or is left out, and the beta line only offers a newer minor or major.

const CHROME_ON_LINUX =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36';
const CHROMEBOOK =
  'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36';

// A file's address is one of the repository's own, as GitHub gives it: the page tells a download
// from a visit to the release page by it.
const asset = (name) => ({
  name,
  browser_download_url: `https://github.com/Robertg761/HA-Desktop-Widget/releases/download/v1.0.0/${name}`,
});
const release = (tag, extra = {}) => ({
  tag_name: tag,
  html_url: `https://example.test/releases/${tag}`,
  prerelease: false,
  draft: false,
  assets: [asset(`HA Desktop Widget-${tag.slice(1)}-linux-x86_64.AppImage`)],
  body: 'x'.repeat(5000),
  ...extra,
});

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

function setUserAgent(userAgent) {
  Object.defineProperty(window.navigator, 'userAgent', { value: userAgent, configurable: true });
}

// Loads site.js into a fresh module registry, as a page load would.
async function loadPage(html, { userAgent = CHROME_ON_LINUX, answers } = {}) {
  document.body.innerHTML = html;
  setUserAgent(userAgent);
  const requests = [];
  global.fetch = jest.fn((url) => {
    requests.push(url);
    const answer = answers ? answers(url) : null;
    return answer
      ? Promise.resolve({ ok: true, json: () => Promise.resolve(answer) })
      : Promise.resolve({ ok: false, status: 403 });
  });
  let site;
  jest.isolateModules(() => {
    site = require('../../website/site.js');
  });
  await flush();
  return { site, requests };
}

const FOOTER = '<span class="footer-version" data-version hidden></span>';
const DOWNLOAD = `
  <div id="recommend"><a id="rec-primary" href="#all"><span data-download-label>Choose</span></a>
    <a id="rec-secondary" href="#all" hidden><span data-download-label></span></a>
    <p id="rec-rpm" hidden><a id="rec-rpm-link" href="https://github.com/latest">Get the .rpm</a></p>
    <p data-version hidden></p>
    <p id="beta-line" hidden><a id="beta-link" href="#"></a></p>
    <p id="rec-arch" hidden></p>
    <details id="install-help"><summary id="install-summary"></summary>
      <p id="install-started" hidden></p><ol id="install-steps"><li>generic</li></ol>
      <p id="install-foot" hidden><a id="install-retry" href="#"></a></p></details></div>
  <p id="no-detect" hidden>computers</p>
  <main><a data-asset="linux-appimage" href="https://github.com/latest">AppImage</a></main>
  ${FOOTER}`;

// What the tests below hold of the download page as it is shipped. The release workflow rewrites
// that page's links with every stable release (scripts/write-download-links.cjs) and commits the
// result to main, so each of these has to hold whatever the latest release has: a link that waits
// for a release (`data-asset-when-released`) is out of sight exactly while the page's own links
// have no file for it. "The download page when GitHub gives no answer" runs them on the page as
// written for a release with every file, and for one from before the newer ones.
const SHIPPED_PAGE_CHECKS = {
  'the .rpm, after the .deb and the AppImage': (page) => {
    expect(page).toMatch(
      /data-asset="linux-deb"[^\n]*\n\s*<a data-asset="linux-appimage"[^\n]*\n\s*<a data-asset="linux-rpm" data-asset-when-released( hidden)? href="/
    );
  },
  'the Linux ARM row, after the Linux row': (page) => {
    const list = page.slice(page.indexOf('<ul class="dl-list">'), page.indexOf('</ul>'));
    expect(list.indexOf('data-os="linux-arm"')).toBeGreaterThan(list.indexOf('data-os="linux"'));
    const armRow = list.slice(list.indexOf('<li data-os="linux-arm"'));
    expect(armRow).toMatch(/^<li data-os="linux-arm" data-asset-when-released( hidden)?>/);
  },
  'the Windows installer for Arm, after the portable build': (page) => {
    const row = page.slice(
      page.indexOf('<li data-os="windows">'),
      page.indexOf('<li data-os="mac">')
    );
    expect(row).toMatch(
      /<a data-asset="win-arm64-setup" data-asset-when-released( hidden)? href="[^"]+">Installer for Arm</
    );
    expect(row.indexOf('data-asset="win-arm64-setup"')).toBeGreaterThan(
      row.indexOf('data-asset="win-portable"')
    );
  },
  'what waits for a release, out of sight while the page has no file for it': (page) => {
    const { writtenDownloadLinks } = require('../../scripts/write-download-links.cjs');
    const has = new Set(writtenDownloadLinks(page).links.map((link) => link.key));
    const hidden = (tag) => / hidden[ >]/.test(tag);
    for (const key of ['linux-rpm', 'win-arm64-setup']) {
      const tag = page.match(new RegExp(`<a data-asset="${key}"[^>]*>`))[0];
      expect([key, hidden(tag)]).toEqual([key, !has.has(key)]);
    }
    const row = page.match(/<li data-os="linux-arm"[^>]*>/)[0];
    const arm = ['linux-arm64-deb', 'linux-arm64-appimage', 'linux-arm64-rpm'];
    expect(hidden(row)).toBe(!arm.some((key) => has.has(key)));
  },
};
const shippedDownloadPage = () =>
  require('fs').readFileSync(
    require('path').resolve(__dirname, '../../website/download.html'),
    'utf8'
  );

const LATEST = '/releases/latest';
const LIST = '/releases?per_page=10';
const answersFor =
  ({ stable, list }) =>
  (url) =>
    url.endsWith(LATEST) ? stable : url.endsWith(LIST) ? list : null;

beforeEach(() => {
  sessionStorage.clear();
  document.documentElement.className = '';
});

describe('device detection', () => {
  const detect = async (userAgent, extra = {}) => {
    setUserAgent(userAgent);
    Object.defineProperty(window.navigator, 'maxTouchPoints', {
      value: 0,
      configurable: true,
      ...extra,
    });
    let site;
    jest.isolateModules(() => {
      global.fetch = jest.fn(() => Promise.resolve({ ok: false }));
      site = require('../../website/site.js');
    });
    await flush();
    return site.detectPlatform();
  };

  it('offers Linux builds to Linux and nothing to a Chromebook', async () => {
    expect(await detect(CHROME_ON_LINUX)).toEqual({ os: 'linux', mobile: false });
    // A Chromebook says "X11; CrOS", which the Linux test used to match, but no build runs there.
    expect(await detect(CHROMEBOOK)).toEqual({ os: null, mobile: false, chromeos: true });
  });

  it('keeps Windows, macOS and phones as they were', async () => {
    expect((await detect('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150')).os).toBe(
      'windows'
    );
    expect((await detect('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605')).os).toBe(
      'mac'
    );
    expect((await detect('Mozilla/5.0 (Linux; Android 14) Chrome/150 Mobile')).mobile).toBe(true);
  });
});

describe('the beta to offer', () => {
  it('offers a beta that starts a newer minor or major, and only that', async () => {
    const { site } = await loadPage('');
    const stable = release('v3.11.0');
    const beta = release('v4.0.0-beta.12', { prerelease: true });
    expect(site.pickBeta(stable, [release('v3.11.1-beta.2', { prerelease: true }), beta])).toBe(
      beta
    );
    // The day 4.0.0 ships, the nightly build is 4.0.1-beta.1: the next fix, not news.
    expect(
      site.pickBeta(release('v4.0.0'), [release('v4.0.1-beta.1', { prerelease: true })])
    ).toBeNull();
    const next = release('v4.1.0-beta.1', { prerelease: true });
    expect(
      site.pickBeta(release('v4.0.0'), [release('v4.0.1-beta.1', { prerelease: true }), next])
    ).toBe(next);
  });

  it('ignores drafts and stable releases, and offers nothing without a stable release to compare', async () => {
    const { site } = await loadPage('');
    const draft = release('v5.0.0-beta.1', { prerelease: true, draft: true });
    expect(site.pickBeta(release('v4.0.0'), [draft, release('v4.2.0')])).toBeNull();
    expect(site.pickBeta(null, [release('v4.0.0-beta.1', { prerelease: true })])).toBeNull();
  });
});

describe('the version label', () => {
  it('shows the latest release from GitHub, and unhides the label', async () => {
    await loadPage(FOOTER, { answers: answersFor({ stable: release('v4.0.0') }) });
    const label = document.querySelector('[data-version]');
    expect(label.textContent).toBe('v4.0.0');
    expect(label.hidden).toBe(false);
  });

  // The tag already starts with a v, and the download page once put "Version " before it.
  it('shows the tag as GitHub names it, with no word in front', async () => {
    await loadPage(DOWNLOAD, { answers: answersFor({ stable: release('v4.0.0'), list: [] }) });
    const labels = [...document.querySelectorAll('[data-version]')].map((el) => el.textContent);
    expect(labels).toEqual(['v4.0.0', 'v4.0.0']);
  });

  it('shows no version at all, instead of a stale one, when GitHub cannot be reached', async () => {
    await loadPage(FOOTER);
    const label = document.querySelector('[data-version]');
    expect(label.textContent).toBe('');
    expect(label.hidden).toBe(true);
  });

  it('names no version in the page source, so a deploy before a release cannot go stale', () => {
    const fs = require('fs');
    const path = require('path');
    const site = path.resolve(__dirname, '../../website');
    for (const file of ['site.js', 'index.html', 'download.html', 'companion.html']) {
      // The download page's links carry the latest stable release's files, written in when that
      // release is recorded (scripts/write-download-links.cjs). Nothing a visitor reads does.
      const source = fs
        .readFileSync(path.join(site, file), 'utf8')
        .replace(/ href="https:\/\/github\.com\/[^"]+\/releases\/download\/[^"]+"/g, '');
      expect(source).not.toMatch(/\bv\d+\.\d+\.\d+\b/);
    }
  });
});

describe('requests to GitHub', () => {
  const answers = answersFor({
    stable: release('v3.11.0'),
    list: [release('v4.0.0-beta.12', { prerelease: true })],
  });

  it('asks once on a page that only shows the version, and not at all on the next page', async () => {
    const first = await loadPage(FOOTER, { answers });
    expect(first.requests).toEqual([expect.stringContaining(LATEST)]);
    // Moving to another page of the site in the same tab.
    const second = await loadPage(FOOTER, { answers });
    expect(second.requests).toEqual([]);
    expect(document.querySelector('[data-version]').textContent).toBe('v3.11.0');
  });

  it('asks for the release list only on the download page', async () => {
    const { requests } = await loadPage(DOWNLOAD, { answers });
    expect(requests.filter((url) => url.endsWith(LATEST))).toHaveLength(1);
    expect(requests.filter((url) => url.endsWith(LIST))).toHaveLength(1);
  });

  it('keeps only what the pages read, so the stored answer stays small', async () => {
    await loadPage(FOOTER, { answers });
    const kept = JSON.parse(sessionStorage.getItem(`hdw-gh:releases/latest`));
    expect(kept.data.body).toBeUndefined();
    expect(kept.data.assets[0]).toEqual(asset('HA Desktop Widget-3.11.0-linux-x86_64.AppImage'));
  });
});

describe('the download page', () => {
  const stable = release('v3.11.0');

  it('offers a beta of a newer minor under a label that names it', async () => {
    const list = [release('v4.0.0-beta.12', { prerelease: true })];
    await loadPage(DOWNLOAD, { answers: answersFor({ stable, list }) });
    expect(document.getElementById('beta-line').hidden).toBe(false);
    expect(document.getElementById('beta-link').textContent).toBe('Try 4.0.0-beta.12');
  });

  it('says nothing about a beta once the stable release has caught up with it', async () => {
    const list = [release('v4.0.1-beta.1', { prerelease: true })];
    await loadPage(DOWNLOAD, { answers: answersFor({ stable: release('v4.0.0'), list }) });
    expect(document.getElementById('beta-line').hidden).toBe(true);
  });

  it('tells a Chromebook there is no build, instead of offering the Linux one', async () => {
    await loadPage(DOWNLOAD, {
      userAgent: CHROMEBOOK,
      answers: answersFor({ stable }),
    });
    expect(document.getElementById('recommend').hidden).toBe(true);
    const message = document.getElementById('no-detect');
    expect(message.hidden).toBe(false);
    expect(message.textContent).toMatch(/ChromeOS/);
  });

  it('adds the keyring requirement to the Linux steps', async () => {
    await loadPage(DOWNLOAD, { answers: answersFor({ stable }) });
    expect(document.getElementById('install-steps').textContent).toMatch(/keyring/i);
  });

  // A double-clicked AppImage exits without a window on Ubuntu 23.10 and later. The steps a Linux
  // visitor sees first send Ubuntu to the .deb; the way around it is in the AppImage's own steps,
  // in the step that says to double-click and not in one of its own after it.
  it('tells Ubuntu users the AppImage runs without the sandbox there', async () => {
    await loadPage(DOWNLOAD, { answers: answersFor({ stable }) });
    const steps = () => [...document.querySelectorAll('#install-steps li')];
    expect(steps()[0].textContent).toMatch(/^The \.deb, for Ubuntu, Debian, Mint and Pop!_OS: /);
    expect(steps()[1].textContent).toMatch(/^The AppImage, for other distros: /);
    const appImage = document.getElementById('rec-secondary');
    appImage.addEventListener('click', (event) => event.preventDefault());
    appImage.click();
    const start = steps().find((step) => /Double-click it to start/.test(step.textContent));
    expect(start.textContent).toMatch(
      /Ubuntu 23\.10 and later it runs without Chromium's sandbox, so the \.deb is the safer choice/
    );
    expect(start.querySelector('a').href).toBe(
      'https://github.com/Robertg761/HA-Desktop-Widget/blob/main/docs/linux-appimage.md'
    );
  });

  it('points the download button at the release page while GitHub cannot be reached', async () => {
    await loadPage(DOWNLOAD);
    for (const id of ['rec-primary', 'rec-secondary']) {
      expect(document.getElementById(id).href).toBe(
        'https://github.com/Robertg761/HA-Desktop-Widget/releases/latest'
      );
    }
    expect(document.getElementById('beta-line').hidden).toBe(true);
    expect(document.getElementById('rec-rpm').hidden).toBe(true);
  });
});

describe('the two Linux downloads', () => {
  const file = (suffix) => asset(`HA-Desktop-Widget-4.3.0-linux-${suffix}`);
  const FILES = [file('x86_64.AppImage'), file('amd64.deb')];
  const RPM = file('x86_64.rpm');
  const stable = release('v4.3.0', { assets: FILES });
  const deb = () => document.getElementById('rec-primary');
  const appImage = () => document.getElementById('rec-secondary');
  // What the button shows. A screen reader hears "Download for" first, from a part out of sight.
  const label = (button) => {
    const shown = button.querySelector('[data-download-label]').cloneNode(true);
    shown.querySelectorAll('.visually-hidden').forEach((el) => el.remove());
    return shown.textContent;
  };
  const steps = () =>
    [...document.querySelectorAll('#install-steps li')].map((li) => li.textContent);
  const press = (link) => {
    link.addEventListener('click', (event) => event.preventDefault());
    link.click();
  };

  it('are two buttons, each naming the distributions it is for', async () => {
    await loadPage(DOWNLOAD, { answers: answersFor({ stable }) });
    expect(label(deb())).toBe('Ubuntu, Debian, Mint, Pop!_OS: .deb');
    expect(label(appImage())).toBe('Other distros: AppImage');
    // The download icon says nothing to a screen reader, so the name of each button does.
    expect(deb().textContent.trim()).toBe('Download for Ubuntu, Debian, Mint, Pop!_OS: .deb');
    expect(appImage().textContent.trim()).toBe('Download for Other distros: AppImage');
    expect(appImage().hidden).toBe(false);
    expect([deb().href, deb().dataset.asset]).toEqual([FILES[1].browser_download_url, 'linux-deb']);
    expect([appImage().href, appImage().dataset.asset]).toEqual([
      FILES[0].browser_download_url,
      'linux-appimage',
    ]);
  });

  it('show the steps for both until one is picked, then the steps for that one', async () => {
    await loadPage(DOWNLOAD, { answers: answersFor({ stable }) });
    expect(steps()).toHaveLength(5);
    expect(steps()[0]).toMatch(
      /^The \.deb, for Ubuntu, Debian, Mint and Pop!_OS: .*sudo apt install/
    );
    expect(steps()[1]).toMatch(/^The AppImage, for other distros: .*allow it to run as a program/);
    expect(document.getElementById('install-started').hidden).toBe(true);

    press(deb());
    expect(document.getElementById('install-started').hidden).toBe(false);
    expect(document.getElementById('install-retry').href).toBe(FILES[1].browser_download_url);
    expect(steps()[0]).toMatch(/^Open the \.deb with your software installer/);
    expect(steps().join(' ')).not.toMatch(/AppImage/);

    press(appImage());
    expect(document.getElementById('install-retry').href).toBe(FILES[0].browser_download_url);
    expect(steps()[0]).toMatch(/^Right-click the AppImage/);
  });

  it('keep the beta on the AppImage, which runs on every distribution', async () => {
    const beta = release('v4.4.0-beta.1', {
      prerelease: true,
      assets: [
        asset('HA-Desktop-Widget-4.4.0-beta.1-linux-amd64.deb'),
        asset('HA-Desktop-Widget-4.4.0-beta.1-linux-x86_64.AppImage'),
      ],
    });
    await loadPage(DOWNLOAD, { answers: answersFor({ stable, list: [beta] }) });
    const link = document.getElementById('beta-link');
    expect(link.href).toBe(beta.assets[1].browser_download_url);
    expect(link.dataset.betaAsset).toBe('linux-appimage');
  });

  it('offer Fedora and openSUSE the .rpm under them, from the release that first has one', async () => {
    const line = () => document.getElementById('rec-rpm');
    const link = () => document.getElementById('rec-rpm-link');
    await loadPage(DOWNLOAD, { answers: answersFor({ stable }) });
    expect(line().hidden).toBe(true);

    sessionStorage.clear();
    const withRpm = release('v4.3.0', { assets: [...FILES, RPM] });
    await loadPage(DOWNLOAD, { answers: answersFor({ stable: withRpm }) });
    expect(line().hidden).toBe(false);
    expect(link().href).toBe(RPM.browser_download_url);
    // jsdom has no layout, so nothing to scroll.
    document.getElementById('install-help').scrollIntoView = () => {};
    press(link());
    expect(steps()[0]).toMatch(
      /sudo dnf install \.\/.*sudo zypper install --allow-unsigned-rpm \.\//
    );
    expect(document.querySelector('#install-steps code .nowrap').textContent).toBe(
      '--allow-unsigned-rpm'
    );
    expect(document.getElementById('install-retry').href).toBe(RPM.browser_download_url);
  });

  it('are one button on Windows and on a Mac, with no word of the .rpm', async () => {
    // The release has an .rpm, which is nothing to offer a Windows or Mac visitor.
    const withRpm = release('v4.3.0', { assets: [...FILES, RPM] });
    for (const [userAgent, name] of [
      ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150', 'Download for Windows'],
      [MAC, 'Download for macOS'],
    ]) {
      sessionStorage.clear();
      await loadPage(DOWNLOAD, { userAgent, answers: answersFor({ stable: withRpm }) });
      expect(label(deb())).toBe(name);
      expect(appImage().hidden).toBe(true);
      expect(document.getElementById('rec-rpm').hidden).toBe(true);
    }
  });

  describe('when GitHub answers late', () => {
    // Loads the page with GitHub's answer held back until `answer()` is called.
    const loadSlowly = async (html, answers) => {
      document.body.innerHTML = html;
      setUserAgent(CHROME_ON_LINUX);
      let answer;
      const held = new Promise((resolve) => {
        answer = resolve;
      });
      global.fetch = jest.fn((url) =>
        held.then(() => ({ ok: true, json: () => Promise.resolve(answers(url)) }))
      );
      jest.isolateModules(() => {
        require('../../website/site.js');
      });
      await flush();
      return async () => {
        answer();
        await flush();
      };
    };
    const started = () => !document.getElementById('install-started').hidden;

    it('keeps the steps of a file the visitor already picked', async () => {
      const html = DOWNLOAD.replace(
        '</main>',
        '<a data-asset="linux-deb" href="https://github.com/Robertg761/HA-Desktop-Widget/releases/latest">.deb</a></main>'
      );
      const answer = await loadSlowly(html, answersFor({ stable }));
      document.getElementById('install-help').scrollIntoView = () => {};
      press(document.querySelector('main [data-asset="linux-deb"]'));
      expect(steps()[0]).toMatch(/^Open the \.deb with your software installer/);
      await answer();
      expect(steps()[0]).toMatch(/^Open the \.deb with your software installer/);
      expect(steps().join(' ')).not.toMatch(/AppImage/);
    });

    it('does not say a download has started when a button still leads to the release page', async () => {
      const answer = await loadSlowly(DOWNLOAD, answersFor({ stable }));
      press(deb());
      // The button names no file yet: the steps stay the ones for both, open for reading.
      expect(document.getElementById('install-help').open).toBe(true);
      expect(started()).toBe(false);
      expect(document.getElementById('install-foot').hidden).toBe(true);
      expect(steps()[0]).toMatch(/^The \.deb, for Ubuntu, Debian, Mint and Pop!_OS: /);
      // Nothing was picked, so the answer still sets the page up as on any other visit.
      await answer();
      expect(deb().href).toBe(FILES[1].browser_download_url);
      expect(steps()[0]).toMatch(/^The \.deb, for Ubuntu, Debian, Mint and Pop!_OS: /);
      press(deb());
      expect(started()).toBe(true);
      expect(steps()[0]).toMatch(/^Open the \.deb with your software installer/);
    });
  });
});

describe('the steps after a download', () => {
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/150';
  const html = DOWNLOAD.replace(
    '<p id="beta-line"',
    '<p id="rec-warn" hidden><span data-warn-text></span></p><p id="beta-line"'
  ).replace(
    '</main>',
    ['win-setup', 'win-portable', 'mac-dmg', 'mac-zip', 'linux-deb', 'linux-rpm']
      .map((key) => `<a data-asset="${key}" href="https://github.com/latest">${key}</a>`)
      .join('') + '</main>'
  );
  const steps = () =>
    [...document.querySelectorAll('#install-steps li')].map((li) => li.textContent);
  const pick = (key) => {
    const link = document.querySelector(`main [data-asset="${key}"]`);
    link.addEventListener('click', (event) => event.preventDefault());
    link.click();
    return steps();
  };
  const CONNECT =
    'Pick a Home Assistant server found on your network or enter its address. Sign in through your browser or use a long-lived access token.';
  const BRING_BACK =
    ' Closing its window only hides it: click the icon, or open the app again, to bring it back.';

  beforeEach(async () => {
    await loadPage(html);
    document.getElementById('install-help').scrollIntoView = () => {};
  });

  // The window has no taskbar button or Dock icon, so a first-time user who closes it has to be
  // told where it went.
  it.each([
    [
      'win-setup',
      'The widget lives in the notification area, by the clock or under the ^ arrow there.',
    ],
    [
      'win-portable',
      'The widget lives in the notification area, by the clock or under the ^ arrow there.',
    ],
    ['mac-dmg', 'The widget lives in the menu bar and has no Dock icon.'],
    ['mac-zip', 'The widget lives in the menu bar and has no Dock icon.'],
    ['linux-appimage', 'The widget lives in the system tray, on desktops that have one.'],
    ['linux-deb', 'The widget lives in the system tray, on desktops that have one.'],
    ['linux-rpm', 'The widget lives in the system tray, on desktops that have one.'],
  ])('for %s say where the app lives, just before connecting', (key, where) => {
    expect(pick(key).slice(-2)).toEqual([where + BRING_BACK, CONNECT]);
  });

  it('say the same before a Linux visitor has picked a file', () => {
    expect(steps().slice(-2)).toEqual([
      `The widget lives in the system tray, on desktops that have one.${BRING_BACK}`,
      CONNECT,
    ]);
  });

  it('get a Windows download past Edge, then past SmartScreen', () => {
    for (const key of ['win-setup', 'win-portable']) {
      expect(pick(key)[1]).toBe(
        'If Edge says the file “isn’t commonly downloaded”, open the … (More actions) menu beside it and choose Keep, then Show more and Keep anyway. If Windows shows a SmartScreen warning, click More info, then Run anyway. The app isn’t code-signed yet.'
      );
    }
  });

  it('say that the portable build takes a few seconds to start', () => {
    expect(pick('win-portable')[0]).toBe(
      'Put the .exe wherever you like and double-click it. Nothing gets installed, and it takes a few seconds to start each time.'
    );
    expect(pick('win-setup')[0]).toBe('Run the installer from your Downloads folder.');
  });

  // macOS 15 took away Control-click, then Open, for an app that is not notarized.
  it('open the Mac app the way each macOS allows', () => {
    for (const key of ['mac-dmg', 'mac-zip']) {
      expect(pick(key)[1]).toBe(
        'macOS 15 or later: open the app once and choose Done on the warning. Then open System Settings → Privacy & Security, scroll down, choose Open Anyway and confirm with your password or Touch ID. macOS 13 or 14: Control-click the app and choose Open. The build isn’t notarized yet.'
      );
    }
  });

  it('warn a Mac visitor of the same, before the download', async () => {
    sessionStorage.clear();
    await loadPage(html, { userAgent: MAC });
    expect(document.getElementById('rec-warn').hidden).toBe(false);
    expect(document.querySelector('[data-warn-text]').textContent).toBe(
      'The app isn’t notarized yet, so macOS blocks the first launch. On macOS 15 or later, allow it with Open Anyway under System Settings → Privacy & Security; on macOS 13 or 14, Control-click it and choose Open.'
    );
    sessionStorage.clear();
    await loadPage(html, { userAgent: WINDOWS });
    // Edge holds the download back before Windows questions the file, so the warning names both.
    expect(document.querySelector('[data-warn-text]').textContent).toBe(
      'The app isn’t code-signed yet, so Edge may hold the download back (choose Keep, then Keep anyway) and Windows may show a SmartScreen warning (click More info, then Run anyway).'
    );
  });
});

describe('the download page without scripts', () => {
  const fs = require('fs');
  const path = require('path');
  const page = fs.readFileSync(path.resolve(__dirname, '../../website/download.html'), 'utf8');
  const text = (html) =>
    html
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim();
  const list = page.slice(page.indexOf('<ol class="install-steps"'), page.indexOf('</ol>'));
  const steps = [...list.matchAll(/<li>(.*?)<\/li>/gs)].map((match) => text(match[1]));

  it('has the steps of every system, with the same warnings as the scripted ones', () => {
    expect(steps).toEqual([
      'Windows: run the installer for your processor. On x64 you can also double-click the portable .exe, which takes a few seconds to start each time. If Edge says the file “isn’t commonly downloaded”, open the … (More actions) menu beside it and choose Keep, then Show more and Keep anyway. If Windows shows a SmartScreen warning, click More info, then Run anyway. The app isn’t code-signed yet. On an Arm computer it needs Windows 11.',
      'macOS: open the .dmg and drag the app into Applications. macOS 15 or later: open the app once and choose Done on the warning. Then open System Settings → Privacy & Security, scroll down, choose Open Anyway and confirm with your password or Touch ID. macOS 13 or 14: Control-click the app and choose Open. The build isn’t notarized yet.',
      'Linux: on Ubuntu, Debian, Mint and Pop!_OS, install the .deb. On Fedora or openSUSE, install the .rpm. On other distros, allow the AppImage to run as a program and double-click it. On Ubuntu 23.10 and later, use the .deb or start the AppImage with --no-sandbox. The widget saves your sign-in in a keyring such as GNOME Keyring or KWallet. Without one, you can choose to save it in an unencrypted file readable only by your user account.',
      'The widget lives in the notification area on Windows (by the clock or under the ^ arrow there), in the menu bar on macOS, and in the system tray on Linux. Closing its window only hides it: click the icon, or open the app again, to bring it back.',
      'Pick a Home Assistant server found on your network or enter its address. Sign in through your browser or use a long-lived access token.',
    ]);
  });

  it('says which Home Assistant it works with', () => {
    const line = page.match(/<p class="rec-req" id="rec-ha">(.*?)<\/p>/s)[1];
    expect(text(line)).toBe(
      'Works with any Home Assistant this computer can reach; the optional companion needs 2026.7+.'
    );
    expect(line).toContain('<a href="/companion">companion</a>');
  });

  it('has one button, which leads to the list of every file, and no second one in sight', () => {
    const buttons = page.slice(
      page.indexOf('<div class="rec-buttons">'),
      page.indexOf('id="rec-rpm"')
    );
    expect(buttons).toMatch(/<a class="btn btn-primary btn-lg" id="rec-primary" href="#all">/);
    expect(buttons).toMatch(
      /<a class="btn btn-primary btn-lg" id="rec-secondary" href="#all" hidden>/
    );
    expect(page).toMatch(
      /<p class="rec-rpm" id="rec-rpm" hidden>On Fedora or openSUSE\? <a id="rec-rpm-link" /
    );
  });

  it('lists the Linux files with the .deb first, as its buttons have them', () => {
    for (const row of ['linux', 'linux-arm']) {
      const from = page.indexOf(`<li data-os="${row}"`);
      const links = [
        ...page.slice(from, page.indexOf('</li>', from)).matchAll(/data-asset="([^"]+)"/g),
      ];
      expect(links.map((match) => match[1].replace('arm64-', ''))).toEqual([
        'linux-deb',
        'linux-appimage',
        'linux-rpm',
      ]);
    }
  });

  it('lets a long button label wrap and a long command break on a narrow screen', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../../website/styles.css'), 'utf8');
    expect(css).toMatch(
      /\.rec-buttons \{ display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; /
    );
    expect(css).toMatch(/\.rec-buttons \.btn \{[^}]*white-space: normal; \}/);
    expect(css).toMatch(
      /@media \(max-width: 860px\) \{\n {2}\.rec-buttons \{ grid-auto-flow: row; grid-auto-rows: 1fr; \}\n\}/
    );
    expect(css).toMatch(
      /\.install-steps code \{ display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; \}/
    );
    // An option of a command is not broken in two, where it would read as two.
    expect(css).toMatch(/^\.nowrap \{ white-space: nowrap; \}$/m);
  });
});

describe('scroll reveals', () => {
  it('reveals everything at once where the browser has no IntersectionObserver', async () => {
    await loadPage('<section><div class="reveal"></div><div class="reveal"></div></section>');
    expect(
      [...document.querySelectorAll('.reveal')].every((el) => el.classList.contains('in'))
    ).toBe(true);
  });

  it('keeps content the stylesheet fallback already showed when the script arrives late', async () => {
    global.IntersectionObserver = class {
      observe() {}
      unobserve() {}
    };
    try {
      await loadPage(
        '<section><div id="shown" class="reveal" style="opacity: 1"></div>' +
          '<div id="fading" class="reveal" style="opacity: 0.4"></div>' +
          '<div id="waiting" class="reveal" style="opacity: 0"></div></section>'
      );
    } finally {
      delete global.IntersectionObserver;
    }
    const revealed = (id) => document.getElementById(id).classList.contains('in');
    expect(revealed('shown')).toBe(true);
    expect(revealed('fading')).toBe(true);
    expect(revealed('waiting')).toBe(false);
  });

  it('marks the page script-driven, which ends the stylesheet fallback for blocked scripts', async () => {
    await loadPage('');
    expect(document.documentElement.classList.contains('js-ready')).toBe(true);
  });
});

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1';
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15 Version/19.0 Safari/605.1.15';

describe('proof of use on the home page', () => {
  const DOWNLOADS = '/downloads.json';

  it('names the release, how long ago it came out, and the package downloads, rounded down', async () => {
    const answers = (url) =>
      url.endsWith(LATEST)
        ? release('v4.1.0', { published_at: new Date(Date.now() - 13 * 86400000).toISOString() })
        : url === DOWNLOADS
          ? { downloads: 7191, countedOn: '2026-12-01' }
          : null;
    const { requests } = await loadPage('<p id="proof"></p>', { answers });
    const text = document.getElementById('proof').textContent;
    expect(text).toBe('Latest v4.1.0, released 13 days ago · 7,100+ downloads');
    // The count comes from the site's own small file, counted at release time: the page no
    // longer pages through every release on the GitHub API to add it up.
    expect(requests).toContain(DOWNLOADS);
    expect(requests.filter((url) => url.includes('/releases?'))).toEqual([]);
    expect(requests.filter((url) => url.startsWith('https://api.github.com'))).toHaveLength(1);
  });

  it('leaves out a count it does not have, rather than showing a wrong one', async () => {
    for (const counted of [null, {}, { downloads: 0 }, { downloads: 'many' }]) {
      sessionStorage.clear();
      const answers = (url) =>
        url.endsWith(LATEST) ? release('v4.1.0') : url === DOWNLOADS ? counted : null;
      await loadPage('<p id="proof"></p>', { answers });
      expect(document.getElementById('proof').textContent).toBe('Latest v4.1.0');
    }
  });

  it('shows the star count on the GitHub button once GitHub answers', async () => {
    const answers = (url) => (url.endsWith(REPO_PATH) ? { stargazers_count: 1234 } : null);
    await loadPage('<span data-stars hidden></span>', { answers });
    const stars = document.querySelector('[data-stars]');
    expect(stars.hidden).toBe(false);
    expect(stars.textContent).toBe('1,234 stars');
  });
});

const REPO_PATH = '/repos/Robertg761/HA-Desktop-Widget';

describe('dates and numbers in the proof line', () => {
  it('rounds down to a floor that stays true', async () => {
    const { site } = await loadPage('');
    expect(site.roundDown(7190)).toBe(7100);
    expect(site.roundDown(12345)).toBe(12000);
    expect(site.roundDown(987)).toBe(980);
  });

  it('says how long ago a release came out in words', async () => {
    const { site } = await loadPage('');
    const now = Date.parse('2026-11-15T12:00:00Z');
    expect(site.releasedAgo('2026-11-15T01:00:00Z', now)).toBe('today');
    expect(site.releasedAgo('2026-11-14T01:00:00Z', now)).toBe('yesterday');
    expect(site.releasedAgo('2026-11-02T12:00:00Z', now)).toBe('13 days ago');
    expect(site.releasedAgo('2026-08-01T12:00:00Z', now)).toBe('4 months ago');
  });
});

describe('phones and keyboards', () => {
  const BUTTON =
    '<a href="/download"><svg><use href="/assets/icons.svg#i-download"/></svg><span data-download-label>Download</span></a>';

  it('turns a phone’s Download buttons into sending the link to a computer', async () => {
    await loadPage(BUTTON, { userAgent: IPHONE });
    expect(document.querySelector('[data-download-label]').textContent).toBe(
      'Send to your computer'
    );
    expect(document.querySelector('use').getAttribute('href')).toContain('#i-send');
    navigator.share = jest.fn(() => Promise.resolve());
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.querySelector('a').dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(navigator.share).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://hadesktopwidget.com/download' })
    );
    delete navigator.share;
  });

  it('leaves a computer’s Download buttons alone', async () => {
    await loadPage(BUTTON, { userAgent: CHROME_ON_LINUX });
    expect(document.querySelector('[data-download-label]').textContent).toBe('Download for Linux');
  });

  // A details element stays open when the keyboard tabs past its last link, which left the menu
  // hanging over the page while focus moved on to the buttons beside it.
  it('closes the menu when focus leaves it, and not while focus moves inside it', async () => {
    await loadPage(`
      <details class="nav-menu" open><summary>Menu</summary>
        <nav class="nav-menu-panel"><a id="first" href="/faq">FAQ</a><a id="last" href="/x">X</a></nav>
      </details>
      <a id="after" href="/download">Download</a>`);
    const menu = document.querySelector('.nav-menu');
    const moveFocus = (from, to) =>
      document
        .getElementById(from)
        .dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: to }));
    moveFocus('first', document.getElementById('last'));
    expect(menu.open).toBe(true);
    moveFocus('last', document.getElementById('after'));
    expect(menu.open).toBe(false);
  });

  it('prints the search shortcut as a Mac keyboard does', async () => {
    await loadPage('<kbd data-mod-key>Ctrl</kbd>', { userAgent: MAC });
    expect(document.querySelector('kbd').textContent).toBe('⌘');
  });
});

describe('a download the latest release may not have yet', () => {
  const RPM_LINK =
    '<a data-asset="linux-rpm" data-asset-when-released hidden href="https://github.com/latest">.rpm<span data-size hidden></span></a>';
  const html = DOWNLOAD.replace('</main>', `${RPM_LINK}</main>`);
  // The link under All downloads; the line under the two Linux buttons is tested with them.
  const rpmLink = () => document.querySelector('main [data-asset="linux-rpm"]');

  // The site deploys from main, so the page knows about the .rpm before a release has one.
  it('keeps the .rpm link out of sight while the latest release has no .rpm', async () => {
    await loadPage(html, { answers: answersFor({ stable: release('v4.2.1') }) });
    expect(rpmLink().hidden).toBe(true);
    await loadPage(html);
    expect(rpmLink().hidden).toBe(true);
  });

  it('shows it, pointing at the file, once the latest release carries one', async () => {
    const rpm = { ...asset('HA-Desktop-Widget-4.3.0-linux-x86_64.rpm'), size: 89 * 1048576 };
    const stable = release('v4.3.0', {
      assets: [asset('HA-Desktop-Widget-4.3.0-linux-x86_64.AppImage'), rpm],
    });
    await loadPage(html, { answers: answersFor({ stable }) });
    expect(rpmLink().hidden).toBe(false);
    expect(rpmLink().href).toBe(rpm.browser_download_url);
    expect(rpmLink().querySelector('[data-size]').textContent).toBe('89 MB');
  });

  it('gives the steps for Fedora and openSUSE when the .rpm is chosen', async () => {
    const stable = release('v4.3.0', {
      assets: [asset('HA-Desktop-Widget-4.3.0-linux-x86_64.rpm')],
    });
    await loadPage(html, { answers: answersFor({ stable }) });
    rpmLink().addEventListener('click', (event) => event.preventDefault());
    // jsdom has no layout, so nothing to scroll.
    document.getElementById('install-help').scrollIntoView = () => {};
    rpmLink().click();
    const steps = document.getElementById('install-steps').textContent;
    expect(steps).toMatch(/sudo dnf install \.\//);
    expect(steps).toMatch(/openSUSE.*sudo zypper install --allow-unsigned-rpm \.\//);
    expect(steps).toMatch(/keyring/i);
  });

  it('is on the download page after the .deb and the AppImage', () => {
    SHIPPED_PAGE_CHECKS['the .rpm, after the .deb and the AppImage'](shippedDownloadPage());
  });
});

describe('the download page for one system', () => {
  it('names that system’s requirement and the warning to expect, and the size of each file', async () => {
    const html = DOWNLOAD.replace(
      '<p id="beta-line"',
      '<p id="rec-req">all</p><p id="rec-warn" hidden><span data-warn-text></span></p><p id="beta-line"'
    ).replace('>AppImage</a>', '>AppImage<span data-size hidden></span></a>');
    const big = { ...asset('HA Desktop Widget-3.11.0-linux-x86_64.AppImage'), size: 131 * 1048576 };
    const answers = (url) => (url.endsWith(LATEST) ? release('v3.11.0', { assets: [big] }) : null);
    await loadPage(html, { answers });
    expect(document.getElementById('rec-req').textContent).toBe('64-bit Linux (x86_64).');
    // Linux has no unsigned-app prompt to warn about.
    expect(document.getElementById('rec-warn').hidden).toBe(true);
    const size = document.querySelector('main [data-size]');
    expect(size.hidden).toBe(false);
    expect(size.textContent).toBe('131 MB');
  });
});

describe('Linux on a 64-bit ARM computer', () => {
  // Firefox says the processor in its user agent; Chromium says x86_64 there and answers a question.
  const FIREFOX_ON_ARM_LINUX =
    'Mozilla/5.0 (X11; Linux aarch64; rv:140.0) Gecko/20100101 Firefox/140.0';
  const ARM_ROW = `
    <li data-os="linux-arm" data-asset-when-released hidden>
      <a data-asset="linux-arm64-appimage" href="https://github.com/latest">AppImage<span data-size hidden></span></a>
      <a data-asset="linux-arm64-deb" href="https://github.com/latest">.deb</a>
      <a data-asset="linux-arm64-rpm" href="https://github.com/latest">.rpm</a>
    </li>`;
  const html = DOWNLOAD.replace(
    '<p id="beta-line"',
    '<p id="rec-req">all</p><p id="beta-line"'
  ).replace('</main>', `${ARM_ROW}</main>`);
  const file = (suffix) => asset(`HA-Desktop-Widget-4.3.0-linux-${suffix}`);
  const X64 = [file('x86_64.AppImage'), file('amd64.deb'), file('x86_64.rpm')];
  const ARM = [
    { ...file('arm64.AppImage'), size: 116 * 1048576 },
    file('arm64.deb'),
    file('aarch64.rpm'),
  ];
  const withArm = release('v4.3.0', { assets: [...X64, ...ARM] });
  const withoutArm = release('v4.2.1', { assets: X64 });
  // The two Linux buttons: the .deb and the AppImage.
  const button = () => document.getElementById('rec-primary');
  const second = () => document.getElementById('rec-secondary');
  const note = () => document.getElementById('rec-arch');
  const row = () => document.querySelector('[data-os="linux-arm"]');
  const RELEASE_PAGE = 'https://github.com/Robertg761/HA-Desktop-Widget/releases/latest';

  afterEach(() => {
    delete window.navigator.userAgentData;
  });

  it('is offered the arm64 .deb and AppImage once the latest release has them', async () => {
    await loadPage(html, {
      userAgent: FIREFOX_ON_ARM_LINUX,
      answers: answersFor({ stable: withArm }),
    });
    expect(button().hidden).toBe(false);
    expect(button().href).toBe(ARM[1].browser_download_url);
    expect(button().dataset.asset).toBe('linux-arm64-deb');
    expect(second().hidden).toBe(false);
    expect(second().href).toBe(ARM[0].browser_download_url);
    expect(second().dataset.asset).toBe('linux-arm64-appimage');
    // And the .rpm for its processor, on the line under them.
    expect(document.getElementById('rec-rpm').hidden).toBe(false);
    expect(document.getElementById('rec-rpm-link').href).toBe(ARM[2].browser_download_url);
    expect(document.getElementById('rec-req').textContent).toBe('64-bit Linux on ARM (arm64).');
    expect(note().hidden).toBe(true);
    expect(document.getElementById('install-steps').textContent).toMatch(
      /allow it to run as a program.*keyring/is
    );
  });

  it('is told there is no build yet while the latest release has none, as before', async () => {
    await loadPage(html, {
      userAgent: FIREFOX_ON_ARM_LINUX,
      answers: answersFor({ stable: withoutArm }),
    });
    expect(button().hidden).toBe(true);
    expect(second().hidden).toBe(true);
    expect(document.getElementById('rec-rpm').hidden).toBe(true);
    expect(note().hidden).toBe(false);
    expect(note().textContent).toBe(
      'There’s no ARM build for Linux yet. The files below are for x86_64 PCs.'
    );
    expect(row().hidden).toBe(true);
  });

  // The three are built together, but a release that lost one still has a build for ARM.
  it('is offered what a release has for ARM, whichever of the files that is', async () => {
    const stable = release('v4.3.0', { assets: [...X64, ARM[1], ARM[2]] });
    await loadPage(html, { userAgent: FIREFOX_ON_ARM_LINUX, answers: answersFor({ stable }) });
    expect(note().hidden).toBe(true);
    expect([button().hidden, button().href]).toEqual([false, ARM[1].browser_download_url]);
    // The button of the file it lacks leads to the release page, never to the x86_64 file.
    expect([second().hidden, second().href]).toEqual([false, RELEASE_PAGE]);
    expect(document.getElementById('rec-rpm-link').href).toBe(ARM[2].browser_download_url);
  });

  it('is pointed at the files marked arm64 when GitHub cannot say what the release has', async () => {
    await loadPage(html, { userAgent: FIREFOX_ON_ARM_LINUX });
    // Neither "no build" nor a link to the x86_64 file: the page does not know.
    expect(button().hidden).toBe(false);
    expect(button().href).toBe(RELEASE_PAGE);
    expect(second().href).toBe(RELEASE_PAGE);
    expect(note().hidden).toBe(false);
    expect(note().textContent).toBe(
      'This computer has an ARM processor. On the release page, pick a file with arm64 or aarch64 in its name.'
    );
    expect(document.getElementById('rec-req').textContent).toBe('64-bit Linux.');
  });

  it('is recognised in Chromium, which only says so when asked', async () => {
    window.navigator.userAgentData = {
      getHighEntropyValues: () => Promise.resolve({ architecture: 'arm' }),
    };
    await loadPage(html, { answers: answersFor({ stable: withArm }) });
    expect(button().href).toBe(ARM[1].browser_download_url);
    expect(second().href).toBe(ARM[0].browser_download_url);
  });

  it('gets the beta for ARM too', async () => {
    const beta = release('v4.4.0-beta.1', {
      prerelease: true,
      assets: [
        asset('HA-Desktop-Widget-4.4.0-beta.1-linux-x86_64.AppImage'),
        asset('HA-Desktop-Widget-4.4.0-beta.1-linux-arm64.AppImage'),
      ],
    });
    await loadPage(html, {
      userAgent: FIREFOX_ON_ARM_LINUX,
      answers: answersFor({ stable: withArm, list: [beta] }),
    });
    expect(document.getElementById('beta-link').href).toBe(beta.assets[1].browser_download_url);
    expect(document.getElementById('beta-link').dataset.betaAsset).toBe('linux-arm64-appimage');
  });

  it('leaves an Intel or AMD computer with the x86_64 files', async () => {
    await loadPage(html, { answers: answersFor({ stable: withArm }) });
    expect(button().href).toBe(X64[1].browser_download_url);
    expect(button().dataset.asset).toBe('linux-deb');
    expect(second().href).toBe(X64[0].browser_download_url);
    expect(second().dataset.asset).toBe('linux-appimage');
    expect(document.getElementById('rec-rpm-link').href).toBe(X64[2].browser_download_url);
    expect(document.getElementById('rec-req').textContent).toBe('64-bit Linux (x86_64).');
    expect(note().hidden).toBe(true);
    // Each link under All downloads leads to the file for its own processor.
    expect(document.querySelector('main [data-asset="linux-appimage"]').href).toBe(
      X64[0].browser_download_url
    );
  });

  it('lists the three ARM files for everyone once the latest release has them', async () => {
    await loadPage(html, { answers: answersFor({ stable: withArm }) });
    expect(row().hidden).toBe(false);
    const links = [...row().querySelectorAll('[data-asset]')];
    expect(links.map((link) => link.href)).toEqual(ARM.map((a) => a.browser_download_url));
    expect(links[0].querySelector('[data-size]').textContent).toBe('116 MB');
  });

  it('keeps that row out of sight until then', async () => {
    await loadPage(html, { answers: answersFor({ stable: withoutArm }) });
    expect(row().hidden).toBe(true);
    await loadPage(html);
    expect(row().hidden).toBe(true);
  });

  it('gives each ARM file the steps of its format', async () => {
    await loadPage(html, { answers: answersFor({ stable: withArm }) });
    document.getElementById('install-help').scrollIntoView = () => {};
    const steps = () => document.getElementById('install-steps').textContent;
    const pick = (key) => {
      const link = row().querySelector(`[data-asset="${key}"]`);
      link.addEventListener('click', (event) => event.preventDefault());
      link.click();
    };
    pick('linux-arm64-deb');
    expect(steps()).toMatch(/sudo apt install \.\//);
    pick('linux-arm64-rpm');
    expect(steps()).toMatch(/sudo dnf install \.\//);
    pick('linux-arm64-appimage');
    expect(steps()).toMatch(/allow it to run as a program/);
  });

  it('never has an x86_64 file behind its buttons while the processor is being asked', async () => {
    let answer;
    window.navigator.userAgentData = {
      getHighEntropyValues: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    };
    // GitHub has answered and every link under All downloads is in place; the browser has not
    // yet said which processor this is.
    await loadPage(html, { answers: answersFor({ stable: withArm }) });
    expect(document.querySelector('main [data-asset="linux-appimage"]').href).toBe(
      X64[0].browser_download_url
    );
    for (const waiting of [button(), second()]) {
      expect(waiting.href).toBe(RELEASE_PAGE);
      expect(waiting.dataset.asset).toBeUndefined();
    }
    answer({ architecture: 'arm', bitness: '64' });
    await flush();
    expect(button().href).toBe(ARM[1].browser_download_url);
    expect(button().dataset.asset).toBe('linux-arm64-deb');
    expect(second().href).toBe(ARM[0].browser_download_url);
    expect(second().dataset.asset).toBe('linux-arm64-appimage');
  });

  it('opens the next steps from its buttons, which name their files late', async () => {
    await loadPage(html, {
      userAgent: FIREFOX_ON_ARM_LINUX,
      answers: answersFor({ stable: withArm }),
    });
    const steps = () => document.getElementById('install-steps').textContent;
    second().addEventListener('click', (event) => event.preventDefault());
    second().click();
    expect(document.getElementById('install-started').hidden).toBe(false);
    expect(document.getElementById('install-retry').href).toBe(ARM[0].browser_download_url);
    expect(steps()).toMatch(/^Right-click the AppImage.*allow it to run as a program/);
    button().addEventListener('click', (event) => event.preventDefault());
    button().click();
    expect(document.getElementById('install-retry').href).toBe(ARM[1].browser_download_url);
    expect(steps()).toMatch(/^Open the \.deb with your software installer/);
  });

  describe('with a beta that has the ARM files before any stable release does', () => {
    const beta = (assets) => release('v4.3.0-beta.1', { prerelease: true, assets });
    const armBeta = beta([
      asset('HA-Desktop-Widget-4.3.0-beta.1-linux-x86_64.AppImage'),
      asset('HA-Desktop-Widget-4.3.0-beta.1-linux-arm64.AppImage'),
    ]);

    it('is offered that beta, though the stable release has nothing for it', async () => {
      await loadPage(html, {
        userAgent: FIREFOX_ON_ARM_LINUX,
        answers: answersFor({ stable: withoutArm, list: [armBeta] }),
      });
      expect(button().hidden).toBe(true);
      expect(note().textContent).toBe(
        'There’s no ARM build for Linux yet. The files below are for x86_64 PCs.'
      );
      expect(document.getElementById('beta-line').hidden).toBe(false);
      const link = document.getElementById('beta-link');
      expect(link.href).toBe(armBeta.assets[1].browser_download_url);
      expect(link.dataset.betaAsset).toBe('linux-arm64-appimage');
      // Its steps open from the link, though the button and its help are out of sight.
      document.getElementById('install-help').scrollIntoView = () => {};
      link.addEventListener('click', (event) => event.preventDefault());
      link.click();
      expect(document.getElementById('install-help').hidden).toBe(false);
      expect(document.getElementById('install-steps').textContent).toMatch(
        /allow it to run as a program/
      );
    });

    it('is offered nothing when the beta has no ARM file either', async () => {
      const x64Beta = beta([asset('HA-Desktop-Widget-4.3.0-beta.1-linux-x86_64.AppImage')]);
      await loadPage(html, {
        userAgent: FIREFOX_ON_ARM_LINUX,
        answers: answersFor({ stable: withoutArm, list: [x64Beta] }),
      });
      expect(button().hidden).toBe(true);
      expect(document.getElementById('beta-line').hidden).toBe(true);
    });
  });

  describe('a 32-bit ARM computer, which has no build', () => {
    const expectNoBuild = () => {
      expect(button().hidden).toBe(true);
      expect(second().hidden).toBe(true);
      expect(note().hidden).toBe(false);
      expect(note().textContent).toBe(
        'There’s no build for 32-bit ARM. The files below are for 64-bit computers.'
      );
    };

    it('is told so in Chromium, which calls both kinds of ARM "arm"', async () => {
      window.navigator.userAgentData = {
        getHighEntropyValues: (hints) =>
          Promise.resolve(
            hints.includes('bitness')
              ? { architecture: 'arm', bitness: '32' }
              : { architecture: 'arm' }
          ),
      };
      await loadPage(html, { answers: answersFor({ stable: withArm }) });
      expectNoBuild();
    });

    it('is told so in Firefox, which names the processor in its user agent', async () => {
      await loadPage(html, {
        userAgent: 'Mozilla/5.0 (X11; Linux armv7l; rv:140.0) Gecko/20100101 Firefox/140.0',
        answers: answersFor({ stable: withArm }),
      });
      expectNoBuild();
      // And is not offered the beta for 64-bit ARM.
      expect(document.getElementById('beta-line').hidden).toBe(true);
    });
  });

  describe('an ARM computer running another system', () => {
    const onArm = () => {
      window.navigator.userAgentData = {
        getHighEntropyValues: () => Promise.resolve({ architecture: 'arm', bitness: '64' }),
      };
    };
    const mac = asset('HA-Desktop-Widget-4.3.0-universal.dmg');
    const windows = asset('HA-Desktop-Widget-4.3.0-win-x64-Setup.exe');
    const all = release('v4.3.0', { assets: [...X64, ...ARM, mac, windows] });

    it('keeps its download on an Apple silicon Mac, whose build is universal', async () => {
      onArm();
      await loadPage(html, {
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/150.0.0.0',
        answers: answersFor({ stable: all }),
      });
      expect(button().hidden).toBe(false);
      expect(button().href).toBe(mac.browser_download_url);
      expect(note().hidden).toBe(true);
    });

    it('keeps its download on Windows on Arm, and is told it runs through emulation', async () => {
      onArm();
      await loadPage(html, {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0.0.0',
        answers: answersFor({ stable: all }),
      });
      expect(button().hidden).toBe(false);
      expect(button().href).toBe(windows.browser_download_url);
      expect(note().hidden).toBe(false);
      expect(note().textContent).toBe('Runs on Windows 11 on Arm through emulation.');
    });
  });

  it('is on the download page as a row of its own, after the Linux row', () => {
    const page = shippedDownloadPage();
    SHIPPED_PAGE_CHECKS['the Linux ARM row, after the Linux row'](page);
    const list = page.slice(page.indexOf('<ul class="dl-list">'), page.indexOf('</ul>'));
    const armRow = list.slice(list.indexOf('<li data-os="linux-arm"'));
    // Each link leads to the file its label names.
    for (const [key, label] of [
      ['linux-arm64-appimage', 'AppImage'],
      ['linux-arm64-deb', '.deb'],
      ['linux-arm64-rpm', '.rpm'],
    ]) {
      expect(armRow).toMatch(new RegExp(`<a data-asset="${key}" href="[^"]+">${label}<`));
    }
  });
});

describe('Windows on Arm', () => {
  // Chromium and Edge say "Win64; x64" on every Windows computer, and name the processor only
  // when asked.
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0.0.0';
  const html = DOWNLOAD.replace(
    '<p id="beta-line"',
    '<p id="rec-req">all</p><p id="beta-line"'
  ).replace(
    '</main>',
    `<li data-os="windows">
      <a data-asset="win-setup" href="https://github.com/latest">Installer</a>
      <a data-asset="win-portable" href="https://github.com/latest">Portable</a>
      <a data-asset="win-arm64-setup" data-asset-when-released hidden href="https://github.com/latest">Installer for Arm<span data-size hidden></span></a>
    </li></main>`
  );
  const file = (suffix) => asset(`HA-Desktop-Widget-4.3.0-win-${suffix}`);
  const X64 = [file('x64-Setup.exe'), file('x64-Portable.exe')];
  const ARM = { ...file('arm64-Setup.exe'), size: 110 * 1048576 };
  const withArm = release('v4.3.0', { assets: [...X64, ARM] });
  const withoutArm = release('v4.2.1', { assets: X64 });
  const button = () => document.getElementById('rec-primary');
  const note = () => document.getElementById('rec-arch');
  const armLink = () => document.querySelector('main [data-asset="win-arm64-setup"]');
  const onArm = () => {
    window.navigator.userAgentData = {
      getHighEntropyValues: () => Promise.resolve({ architecture: 'arm' }),
    };
  };

  afterEach(() => {
    delete window.navigator.userAgentData;
  });

  it('is offered the arm64 installer once the latest release has one', async () => {
    onArm();
    await loadPage(html, { userAgent: WINDOWS, answers: answersFor({ stable: withArm }) });
    expect(button().hidden).toBe(false);
    expect(button().href).toBe(ARM.browser_download_url);
    expect(button().dataset.asset).toBe('win-arm64-setup');
    expect(document.getElementById('rec-req').textContent).toBe('Windows 11 on Arm.');
    // Nothing runs through emulation any more, so the page does not say so.
    expect(note().hidden).toBe(true);
    expect(document.getElementById('install-steps').textContent).toMatch(
      /Run the installer.*SmartScreen/is
    );
  });

  it('gets the x64 installer, which runs through emulation, while the release has no other', async () => {
    onArm();
    await loadPage(html, { userAgent: WINDOWS, answers: answersFor({ stable: withoutArm }) });
    expect(button().hidden).toBe(false);
    expect(button().href).toBe(X64[0].browser_download_url);
    expect(button().dataset.asset).toBe('win-setup');
    expect(note().hidden).toBe(false);
    expect(note().textContent).toBe('Runs on Windows 11 on Arm through emulation.');
    // Windows 10 on Arm cannot run the x64 installer, so the line above the note does not name it.
    expect(document.getElementById('rec-req').textContent).toBe('Windows 11 on Arm.');
    expect(armLink().hidden).toBe(true);
  });

  it('is given the installer itself, not the block map that carries its name', async () => {
    onArm();
    // GitHub lists a release's files by name, so the block map comes before nothing here, but
    // the page must not depend on that.
    const stable = release('v4.3.0', {
      assets: [file('arm64-Setup.exe.blockmap'), file('x64-Setup.exe.blockmap'), ...X64, ARM],
    });
    await loadPage(html, { userAgent: WINDOWS, answers: answersFor({ stable }) });
    expect(button().href).toBe(ARM.browser_download_url);
    expect(armLink().href).toBe(ARM.browser_download_url);
    expect(document.querySelector('main [data-asset="win-setup"]').href).toBe(
      X64[0].browser_download_url
    );
  });

  it('keeps the x64 installer for a browser that says the processor is a 32-bit ARM', async () => {
    // Windows on 32-bit ARM is long gone, so this is a browser giving an odd answer on a PC
    // that can run the x64 installer: it is not told there is no build, as on Linux.
    window.navigator.userAgentData = {
      getHighEntropyValues: () => Promise.resolve({ architecture: 'arm', bitness: '32' }),
    };
    await loadPage(html, { userAgent: WINDOWS, answers: answersFor({ stable: withArm }) });
    expect(button().hidden).toBe(false);
    expect(button().href).toBe(X64[0].browser_download_url);
    expect(button().dataset.asset).toBe('win-setup');
    expect(note().hidden).toBe(true);
    expect(document.getElementById('install-help').hidden).toBe(false);
  });

  it('is pointed at the installer marked arm64 when GitHub cannot say what the release has', async () => {
    onArm();
    await loadPage(html, { userAgent: WINDOWS });
    expect(button().hidden).toBe(false);
    expect(button().href).toBe('https://github.com/Robertg761/HA-Desktop-Widget/releases/latest');
    expect(note().hidden).toBe(false);
    expect(note().textContent).toBe(
      'This computer has an ARM processor. On the release page, pick the installer with arm64 in its name. The x64 one also runs on Windows 11 on Arm, through emulation.'
    );
  });

  it('gets the beta for Arm too, or the beta’s page when that beta has no Arm installer', async () => {
    onArm();
    const beta = release('v4.4.0-beta.1', {
      prerelease: true,
      assets: [
        asset('HA-Desktop-Widget-4.4.0-beta.1-win-x64-Setup.exe'),
        asset('HA-Desktop-Widget-4.4.0-beta.1-win-arm64-Setup.exe'),
      ],
    });
    await loadPage(html, {
      userAgent: WINDOWS,
      answers: answersFor({ stable: withArm, list: [beta] }),
    });
    expect(document.getElementById('beta-link').href).toBe(beta.assets[1].browser_download_url);
    expect(document.getElementById('beta-link').dataset.betaAsset).toBe('win-arm64-setup');
  });

  it('gets the Arm installer of a beta before any stable release has one', async () => {
    onArm();
    const beta = release('v4.3.0-beta.1', {
      prerelease: true,
      assets: [
        asset('HA-Desktop-Widget-4.3.0-beta.1-win-x64-Setup.exe'),
        asset('HA-Desktop-Widget-4.3.0-beta.1-win-arm64-Setup.exe'),
      ],
    });
    await loadPage(html, {
      userAgent: WINDOWS,
      answers: answersFor({ stable: withoutArm, list: [beta] }),
    });
    // The stable download is still the x64 installer, through emulation.
    expect(button().href).toBe(X64[0].browser_download_url);
    expect(document.getElementById('beta-link').href).toBe(beta.assets[1].browser_download_url);
    expect(document.getElementById('beta-link').dataset.betaAsset).toBe('win-arm64-setup');
    // An Intel or AMD computer is offered the same beta's x64 installer.
    delete window.navigator.userAgentData;
    sessionStorage.clear();
    await loadPage(html, {
      userAgent: WINDOWS,
      answers: answersFor({ stable: withoutArm, list: [beta] }),
    });
    expect(document.getElementById('beta-link').href).toBe(beta.assets[0].browser_download_url);
  });

  it('has no file behind its button until the processor is known', async () => {
    let answer;
    window.navigator.userAgentData = {
      getHighEntropyValues: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    };
    await loadPage(html, { userAgent: WINDOWS, answers: answersFor({ stable: withArm }) });
    expect(button().href).toBe('https://github.com/Robertg761/HA-Desktop-Widget/releases/latest');
    answer({ architecture: 'arm', bitness: '64' });
    await flush();
    expect(button().href).toBe(ARM.browser_download_url);
  });

  it('leaves an Intel or AMD computer with the x64 installer and says nothing of Arm', async () => {
    await loadPage(html, { userAgent: WINDOWS, answers: answersFor({ stable: withArm }) });
    expect(button().href).toBe(X64[0].browser_download_url);
    expect(button().dataset.asset).toBe('win-setup');
    expect(document.getElementById('rec-req').textContent).toBe('Windows 10 or 11, 64-bit.');
    expect(note().hidden).toBe(true);
  });

  it('lists the Arm installer for everyone once the latest release has it, and not before', async () => {
    await loadPage(html, { userAgent: WINDOWS, answers: answersFor({ stable: withArm }) });
    expect(armLink().hidden).toBe(false);
    expect(armLink().href).toBe(ARM.browser_download_url);
    expect(armLink().querySelector('[data-size]').textContent).toBe('110 MB');
    // The x64 links are not taken for it, nor it for them.
    expect(document.querySelector('main [data-asset="win-setup"]').href).toBe(
      X64[0].browser_download_url
    );
    // A page keeps GitHub's answer for the session, so each of these starts a new one.
    sessionStorage.clear();
    await loadPage(html, { userAgent: WINDOWS, answers: answersFor({ stable: withoutArm }) });
    expect(armLink().hidden).toBe(true);
    sessionStorage.clear();
    await loadPage(html, { userAgent: WINDOWS });
    expect(armLink().hidden).toBe(true);
  });

  it('gives the Arm installer the installer’s steps', async () => {
    // Picked from the list on another system, whose own steps are showing until then.
    await loadPage(html, { answers: answersFor({ stable: withArm }) });
    expect(document.getElementById('install-steps').textContent).not.toMatch(/Run the installer/);
    document.getElementById('install-help').scrollIntoView = () => {};
    armLink().addEventListener('click', (event) => event.preventDefault());
    armLink().click();
    expect(document.getElementById('install-steps').textContent).toMatch(/Run the installer/);
  });

  it('is on the download page in the Windows row, out of sight until a release has it', () => {
    const page = shippedDownloadPage();
    SHIPPED_PAGE_CHECKS['the Windows installer for Arm, after the portable build'](page);
    SHIPPED_PAGE_CHECKS['what waits for a release, out of sight while the page has no file for it'](
      page
    );
  });
});

describe('the download page when GitHub gives no answer', () => {
  const fs = require('fs');
  const path = require('path');
  const {
    LINK_KINDS,
    writeDownloadLinks,
    writtenDownloadLinks,
  } = require('../../scripts/write-download-links.cjs');
  const { expectedReleaseFiles } = require('../../scripts/check-release-files.cjs');
  const shipped = fs.readFileSync(path.resolve(__dirname, '../../website/download.html'), 'utf8');
  const body = (page) => page.slice(page.indexOf('<body'), page.indexOf('</body>'));
  const DOWNLOAD_URL = 'https://github.com/Robertg761/HA-Desktop-Widget/releases/download';
  const fileOf = (version, suffix) =>
    `${DOWNLOAD_URL}/v${version}/HA-Desktop-Widget-${version}-${suffix}`;
  /** The page as the release workflow leaves it after a release with these files. */
  const pageFor = (version, names) =>
    body(
      writeDownloadLinks(shipped, {
        tag: `v${version}`,
        assets: names.map((name) => ({
          name,
          size: 110 * 1048576,
          url: `${DOWNLOAD_URL}/v${version}/${name}`,
        })),
      })
    );
  /** The whole page, not only its body, as the workflow commits it. */
  const fullPage = (version, pick) =>
    writeDownloadLinks(shipped, {
      tag: `v${version}`,
      assets: pick(expectedReleaseFiles(version)).map((name) => ({
        name,
        size: 110 * 1048576,
        url: `${DOWNLOAD_URL}/v${version}/${name}`,
      })),
    });
  const NEW = pageFor('4.3.0', expectedReleaseFiles('4.3.0'));
  // Before the .rpm, the Linux ARM builds and the Windows installer for Arm.
  const OLD = pageFor(
    '4.2.1',
    expectedReleaseFiles('4.2.1').filter((name) => !/\.rpm$|arm64|aarch64/.test(name))
  );
  const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0.0.0';
  const FIREFOX_ON_ARM_LINUX =
    'Mozilla/5.0 (X11; Linux aarch64; rv:140.0) Gecko/20100101 Firefox/140.0';
  const RELEASE_PAGE = 'https://github.com/Robertg761/HA-Desktop-Widget/releases/latest';
  const button = () => document.getElementById('rec-primary');
  const second = () => document.getElementById('rec-secondary');
  const note = () => document.getElementById('rec-arch');
  const onArm = () => {
    window.navigator.userAgentData = {
      getHighEntropyValues: () => Promise.resolve({ architecture: 'arm', bitness: '64' }),
    };
  };

  afterEach(() => {
    delete window.navigator.userAgentData;
  });

  // loadPage answers every request with a refusal unless told otherwise: GitHub's rate limit.
  it('leads a Windows visitor straight to the installer written into the page', async () => {
    const { requests } = await loadPage(NEW, { userAgent: WINDOWS });
    expect(requests.some((address) => address.endsWith(LATEST))).toBe(true);
    expect(button().href).toBe(fileOf('4.3.0', 'win-x64-Setup.exe'));
    expect(button().dataset.asset).toBe('win-setup');
    // The version the links lead to, and no other.
    const label = document.querySelector('#recommend [data-version]');
    expect([label.textContent, label.hidden]).toEqual(['v4.3.0', false]);
    // There is no knowing of a beta without GitHub.
    expect(document.getElementById('beta-line').hidden).toBe(true);
  });

  it('leads a Mac visitor to the disk image', async () => {
    await loadPage(NEW, { userAgent: MAC });
    expect(button().href).toBe(fileOf('4.3.0', 'universal.dmg'));
  });

  it('leads a Linux visitor to the .deb and the AppImage, and offers the .rpm', async () => {
    await loadPage(NEW);
    expect(button().href).toBe(fileOf('4.3.0', 'linux-amd64.deb'));
    expect(second().href).toBe(fileOf('4.3.0', 'linux-x86_64.AppImage'));
    expect(document.getElementById('rec-rpm').hidden).toBe(false);
    expect(document.getElementById('rec-rpm-link').href).toBe(fileOf('4.3.0', 'linux-x86_64.rpm'));
  });

  it('picks the files for ARM where the browser says the processor is one', async () => {
    await loadPage(NEW, { userAgent: FIREFOX_ON_ARM_LINUX });
    expect(button().href).toBe(fileOf('4.3.0', 'linux-arm64.deb'));
    expect(second().href).toBe(fileOf('4.3.0', 'linux-arm64.AppImage'));
    expect(document.getElementById('rec-rpm-link').href).toBe(fileOf('4.3.0', 'linux-aarch64.rpm'));
    expect(document.getElementById('rec-req').textContent).toBe('64-bit Linux on ARM (arm64).');
    expect(note().hidden).toBe(true);

    sessionStorage.clear();
    onArm();
    await loadPage(NEW, { userAgent: WINDOWS });
    expect(button().href).toBe(fileOf('4.3.0', 'win-arm64-Setup.exe'));
    expect(button().dataset.asset).toBe('win-arm64-setup');
    expect(note().hidden).toBe(true);
  });

  // The page's links may be a release behind, so it does not say "no ARM build yet" on their
  // word alone, as it does on GitHub's. It says what it knows and sends the visitor to look.
  it('does not claim to know that there is nothing for ARM when only the page says so', async () => {
    await loadPage(OLD, { userAgent: FIREFOX_ON_ARM_LINUX });
    expect(note().textContent).toBe(
      'This computer has an ARM processor, and v4.2.1 has no build for it. A newer release may: on the release page, look for a file with arm64 or aarch64 in its name.'
    );
    // The buttons lead to the release page, never to the x86_64 files written into the page.
    expect([button().hidden, button().href]).toEqual([false, RELEASE_PAGE]);
    expect([second().hidden, second().href]).toEqual([false, RELEASE_PAGE]);
    expect(document.getElementById('rec-rpm').hidden).toBe(true);
    expect(document.getElementById('rec-req').textContent).toBe('64-bit Linux.');

    sessionStorage.clear();
    onArm();
    await loadPage(OLD, { userAgent: WINDOWS });
    expect(button().href).toBe(fileOf('4.2.1', 'win-x64-Setup.exe'));
    expect(note().textContent).toBe('Runs on Windows 11 on Arm through emulation.');

    sessionStorage.clear();
    delete window.navigator.userAgentData;
    await loadPage(OLD);
    expect(button().href).toBe(fileOf('4.2.1', 'linux-amd64.deb'));
    expect(document.getElementById('rec-rpm').hidden).toBe(true);
  });

  it('shows the list of every file as it was written: links, sizes, and what is out of sight', async () => {
    await loadPage(OLD);
    const link = (key) => document.querySelector(`.dl-list [data-asset="${key}"]`);
    expect(link('mac-dmg').href).toBe(fileOf('4.2.1', 'universal.dmg'));
    expect(link('mac-dmg').querySelector('[data-size]').textContent).toBe('110 MB');
    expect(link('linux-rpm').hidden).toBe(true);
    expect(link('win-arm64-setup').hidden).toBe(true);
    expect(document.querySelector('[data-os="linux-arm"]').hidden).toBe(true);
  });

  // The release workflow commits the rewritten page to main, and CI on that commit gates the next
  // nightly beta and the next release. A test of the shipped page that only holds for the release
  // of the day it was written would turn main red at the first release with a new kind of file.
  describe.each([
    ['a release with every file', () => fullPage('4.3.0', (names) => names)],
    [
      'a release from before the .rpm and the ARM files',
      () => fullPage('4.2.1', (names) => names.filter((n) => !/\.rpm$|arm64|aarch64/.test(n))),
    ],
    ['the page as it is shipped', () => shipped],
  ])('the page written for %s', (_name, page) => {
    it.each(Object.keys(SHIPPED_PAGE_CHECKS))('still has %s', (check) => {
      SHIPPED_PAGE_CHECKS[check](page());
    });
  });

  it('works on the page as it is shipped', async () => {
    const written = writtenDownloadLinks(shipped);
    await loadPage(body(shipped), { userAgent: WINDOWS });
    expect(button().href).toBe(written.links.find((link) => link.key === 'win-setup').url);
    expect(document.querySelector('#recommend [data-version]').textContent).toBe(written.tag);
  });

  it('goes by GitHub’s answer when there is one: a newer release replaces every link', async () => {
    const newer = release('v4.4.0', {
      assets: expectedReleaseFiles('4.4.0').map((name) => ({
        ...asset(name),
        size: 120 * 1048576,
      })),
    });
    await loadPage(OLD, { answers: answersFor({ stable: newer }) });
    const at = (suffix) => asset(`HA-Desktop-Widget-4.4.0-${suffix}`).browser_download_url;
    expect(button().href).toBe(at('linux-amd64.deb'));
    expect(second().href).toBe(at('linux-x86_64.AppImage'));
    expect(document.querySelector('#recommend [data-version]').textContent).toBe('v4.4.0');
    const link = (key) => document.querySelector(`.dl-list [data-asset="${key}"]`);
    expect(link('mac-dmg').href).toBe(at('universal.dmg'));
    expect(link('mac-dmg').querySelector('[data-size]').textContent).toBe('120 MB');
    // What the older release did not have comes into sight.
    expect(link('linux-rpm').hidden).toBe(false);
    expect(document.querySelector('[data-os="linux-arm"]').hidden).toBe(false);
  });

  // The list would otherwise offer one version's installer next to another's portable build.
  it('takes a written link back to the release page when GitHub’s release has no such file', async () => {
    const newer = release('v4.4.0', {
      assets: expectedReleaseFiles('4.4.0')
        .filter((name) => !/Portable\.exe$|\.zip$/.test(name))
        .map((name) => asset(name)),
    });
    await loadPage(OLD, { userAgent: WINDOWS, answers: answersFor({ stable: newer }) });
    const link = (key) => document.querySelector(`.dl-list [data-asset="${key}"]`);
    for (const key of ['win-portable', 'mac-zip']) {
      expect([key, link(key).href]).toEqual([key, RELEASE_PAGE]);
      expect(link(key).querySelector('[data-size]').hidden).toBe(true);
    }
    expect(link('win-setup').href).toBe(
      asset('HA-Desktop-Widget-4.4.0-win-x64-Setup.exe').browser_download_url
    );
    expect(document.body.innerHTML).not.toContain('/releases/download/v4.2.1/');
  });

  // The page is a release behind from the day a release is published until the next deploy.
  it('measures a beta against the newest stable release GitHub lists, not the one written', async () => {
    const list = [
      release('v4.3.1-beta.1', { prerelease: true }),
      release('v4.3.0'),
      release('v4.3.0-beta.4', { prerelease: true }),
    ];
    // The latest release is refused; the list is answered.
    await loadPage(OLD, { answers: (url) => (url.endsWith(LIST) ? list : null) });
    // 4.3.1-beta.1 is the next fix after 4.3.0, not news, though the page is written for 4.2.1.
    expect(document.getElementById('beta-line').hidden).toBe(true);

    sessionStorage.clear();
    const news = [release('v4.4.0-beta.1', { prerelease: true }), ...list];
    await loadPage(OLD, { answers: (url) => (url.endsWith(LIST) ? news : null) });
    expect(document.getElementById('beta-link').textContent).toBe('Try 4.4.0-beta.1');
  });

  it('stops waiting for an answer that does not come', async () => {
    const realSetTimeout = window.setTimeout;
    const waits = [];
    // The page's own wait is held here and let go by hand; every other timer runs as usual.
    const spy = jest.spyOn(window, 'setTimeout').mockImplementation((callback, ms, ...args) => {
      if (ms >= 1000) {
        waits.push({ ms, run: () => callback(...args) });
        return 0;
      }
      return realSetTimeout(callback, ms, ...args);
    });
    try {
      document.body.innerHTML = NEW;
      setUserAgent(WINDOWS);
      global.fetch = jest.fn(() => new Promise(() => {}));
      jest.isolateModules(() => {
        require('../../website/site.js');
      });
      await flush();
      // The button leads to the written file already: an Intel or AMD computer needs no other.
      expect(button().href).toBe(fileOf('4.3.0', 'win-x64-Setup.exe'));
      // The version and the beta wait for GitHub, for the four seconds it is given.
      const label = document.querySelector('#recommend [data-version]');
      expect(label.hidden).toBe(true);
      expect(waits.map((wait) => wait.ms)).toEqual([4000]);
      waits[0].run();
      await flush();
      expect(button().href).toBe(fileOf('4.3.0', 'win-x64-Setup.exe'));
      expect([label.textContent, label.hidden]).toEqual(['v4.3.0', false]);
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps an ARM computer’s button off the written files until it knows which are its own', async () => {
    const realSetTimeout = window.setTimeout;
    const waits = [];
    const spy = jest.spyOn(window, 'setTimeout').mockImplementation((callback, ms, ...args) => {
      if (ms >= 1000) {
        waits.push(() => callback(...args));
        return 0;
      }
      return realSetTimeout(callback, ms, ...args);
    });
    try {
      document.body.innerHTML = NEW;
      setUserAgent(FIREFOX_ON_ARM_LINUX);
      global.fetch = jest.fn(() => new Promise(() => {}));
      jest.isolateModules(() => {
        require('../../website/site.js');
      });
      await flush();
      // Never the x86_64 file in the meantime.
      expect([button().href, second().href]).toEqual([RELEASE_PAGE, RELEASE_PAGE]);
      waits[0]();
      await flush();
      expect(button().href).toBe(fileOf('4.3.0', 'linux-arm64.deb'));
    } finally {
      spy.mockRestore();
    }
  });

  it('asks GitHub as before, with no wait of its own, on a page with no written links', async () => {
    const spy = jest.spyOn(window, 'setTimeout');
    try {
      const { requests } = await loadPage(`<main><a href="/download">Download</a></main>${FOOTER}`);
      expect(requests.some((address) => address.endsWith(LATEST))).toBe(true);
      expect(spy.mock.calls.filter(([, ms]) => ms >= 1000)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('reads only the links of the list, of one release, and passes over one it cannot read', async () => {
    const odd = NEW.replace(
      '</main>',
      `<a data-asset="win-setup" href="${DOWNLOAD_URL}/v4.2.1/old-Setup.exe">old</a>` +
        `<a data-asset="mac-zip" href="${DOWNLOAD_URL}/v4.3.0/%E0%A4%A.zip">odd</a></main>` +
        `<a data-asset="mac-dmg" href="${DOWNLOAD_URL}/v9.9.9/outside-main.dmg">outside</a>`
    );
    await loadPage(odd, { userAgent: MAC });
    // The first release read is the page's; a link of another, or outside the page's main part,
    // or with an address that does not decode, changes nothing.
    expect(document.querySelector('#recommend [data-version]').textContent).toBe('v4.3.0');
    expect(button().href).toBe(fileOf('4.3.0', 'universal.dmg'));
  });

  it('still says it does not know on a page with nothing written into it', async () => {
    const bare = body(shipped).replace(
      / href="https:\/\/github\.com\/[^"]+\/releases\/download\/[^"]+"/g,
      ` href="${RELEASE_PAGE}"`
    );
    await loadPage(bare, { userAgent: WINDOWS });
    expect(button().href).toBe(RELEASE_PAGE);
    expect(document.querySelector('#recommend [data-version]').hidden).toBe(true);
  });

  it('reads the same file for each link as the script that writes them', async () => {
    const { site } = await loadPage('');
    expect(Object.keys(site.ASSET_PATTERNS).sort()).toEqual(Object.keys(LINK_KINDS).sort());
    const names = expectedReleaseFiles('4.3.0');
    const written = writtenDownloadLinks(
      writeDownloadLinks(shipped, {
        tag: 'v4.3.0',
        assets: names.map((name) => ({ name, size: 1, url: `${DOWNLOAD_URL}/v4.3.0/${name}` })),
      })
    );
    for (const [key, pattern] of Object.entries(site.ASSET_PATTERNS)) {
      const picked = names.filter((name) => pattern.test(name));
      expect([key, picked]).toEqual([key, [written.links.find((link) => link.key === key).name]]);
    }
  });
});
