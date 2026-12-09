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

const asset = (name) => ({ name, browser_download_url: `https://example.test/${name}` });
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
    <p data-version hidden></p>
    <p id="beta-line" hidden><a id="beta-link" href="#"></a></p>
    <p id="rec-arch" hidden></p>
    <details id="install-help"><summary id="install-summary"></summary>
      <p id="install-started" hidden></p><ol id="install-steps"><li>generic</li></ol>
      <p id="install-foot" hidden><a id="install-retry" href="#"></a></p></details></div>
  <p id="no-detect" hidden>computers</p>
  <main><a data-asset="linux-appimage" href="https://github.com/latest">AppImage</a></main>
  ${FOOTER}`;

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
      expect(fs.readFileSync(path.join(site, file), 'utf8')).not.toMatch(/\bv\d+\.\d+\.\d+\b/);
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

  // A double-clicked AppImage exits without a window on Ubuntu 23.10 and later, and these steps
  // replace the page's own for every Linux visitor, so they are where the way around it has to be.
  // It belongs to the step that tells them to double-click, not to a step of its own after it.
  it('tells Ubuntu users what to do when the AppImage will not start', async () => {
    await loadPage(DOWNLOAD, { answers: answersFor({ stable }) });
    const start = [...document.querySelectorAll('#install-steps li')].find((step) =>
      /Double-click it to start/.test(step.textContent)
    );
    expect(start.textContent).toMatch(/Ubuntu 23\.10 and later.*\.deb.*--no-sandbox/);
    expect(start.querySelector('a').href).toBe(
      'https://github.com/Robertg761/HA-Desktop-Widget/blob/main/docs/linux-appimage.md'
    );
  });

  it('points the download button at the release page while GitHub cannot be reached', async () => {
    await loadPage(DOWNLOAD);
    expect(document.getElementById('rec-primary').href).toBe(
      'https://github.com/Robertg761/HA-Desktop-Widget/releases/latest'
    );
    expect(document.getElementById('beta-line').hidden).toBe(true);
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
  const rpmLink = () => document.querySelector('[data-asset="linux-rpm"]');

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

  it('is on the download page, hidden, next to the .deb', () => {
    const fs = require('fs');
    const path = require('path');
    const page = fs.readFileSync(path.resolve(__dirname, '../../website/download.html'), 'utf8');
    expect(page).toMatch(
      /data-asset="linux-deb"[^\n]*\n\s*<a data-asset="linux-rpm" data-asset-when-released hidden /
    );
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
  const button = () => document.getElementById('rec-primary');
  const note = () => document.getElementById('rec-arch');
  const row = () => document.querySelector('[data-os="linux-arm"]');

  afterEach(() => {
    delete window.navigator.userAgentData;
  });

  it('is offered the arm64 AppImage once the latest release has one', async () => {
    await loadPage(html, {
      userAgent: FIREFOX_ON_ARM_LINUX,
      answers: answersFor({ stable: withArm }),
    });
    expect(button().hidden).toBe(false);
    expect(button().href).toBe(ARM[0].browser_download_url);
    expect(button().dataset.asset).toBe('linux-arm64-appimage');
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
    expect(note().hidden).toBe(false);
    expect(note().textContent).toBe(
      'There’s no ARM build for Linux yet. The files below are for x86_64 PCs.'
    );
    expect(row().hidden).toBe(true);
  });

  it('is pointed at the files marked arm64 when GitHub cannot say what the release has', async () => {
    await loadPage(html, { userAgent: FIREFOX_ON_ARM_LINUX });
    // Neither "no build" nor a link to the x86_64 file: the page does not know.
    expect(button().hidden).toBe(false);
    expect(button().href).toBe('https://github.com/Robertg761/HA-Desktop-Widget/releases/latest');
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
    expect(button().href).toBe(ARM[0].browser_download_url);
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

  it('leaves an Intel or AMD computer with the x86_64 AppImage', async () => {
    await loadPage(html, { answers: answersFor({ stable: withArm }) });
    expect(button().href).toBe(X64[0].browser_download_url);
    expect(button().dataset.asset).toBe('linux-appimage');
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

  it('never has the x86_64 AppImage behind its button while the processor is being asked', async () => {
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
    expect(button().href).toBe('https://github.com/Robertg761/HA-Desktop-Widget/releases/latest');
    expect(button().dataset.asset).toBeUndefined();
    answer({ architecture: 'arm', bitness: '64' });
    await flush();
    expect(button().href).toBe(ARM[0].browser_download_url);
    expect(button().dataset.asset).toBe('linux-arm64-appimage');
  });

  it('opens the next steps from its button, which names its file late', async () => {
    await loadPage(html, {
      userAgent: FIREFOX_ON_ARM_LINUX,
      answers: answersFor({ stable: withArm }),
    });
    button().addEventListener('click', (event) => event.preventDefault());
    button().click();
    expect(document.getElementById('install-started').hidden).toBe(false);
    expect(document.getElementById('install-retry').href).toBe(ARM[0].browser_download_url);
    expect(document.getElementById('install-steps').textContent).toMatch(
      /allow it to run as a program/
    );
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

  it('is on the download page as a row of its own, hidden, after the Linux row', () => {
    const fs = require('fs');
    const path = require('path');
    const page = fs.readFileSync(path.resolve(__dirname, '../../website/download.html'), 'utf8');
    const list = page.slice(page.indexOf('<ul class="dl-list">'), page.indexOf('</ul>'));
    expect(list.indexOf('data-os="linux-arm"')).toBeGreaterThan(list.indexOf('data-os="linux"'));
    const armRow = list.slice(list.indexOf('<li data-os="linux-arm"'));
    expect(armRow).toMatch(/^<li data-os="linux-arm" data-asset-when-released hidden>/);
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
    expect(document.getElementById('rec-req').textContent).toBe('Windows 10 or 11 on Arm (arm64).');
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
    expect(document.getElementById('rec-req').textContent).toBe('Windows 10 or 11, 64-bit.');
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

  it('is on the download page in the Windows row, hidden until a release has it', () => {
    const fs = require('fs');
    const path = require('path');
    const page = fs.readFileSync(path.resolve(__dirname, '../../website/download.html'), 'utf8');
    const row = page.slice(
      page.indexOf('<li data-os="windows">'),
      page.indexOf('<li data-os="mac">')
    );
    expect(row).toMatch(
      /<a data-asset="win-arm64-setup" data-asset-when-released hidden href="[^"]+">Installer for Arm</
    );
    expect(row.indexOf('data-asset="win-arm64-setup"')).toBeGreaterThan(
      row.indexOf('data-asset="win-portable"')
    );
  });
});
