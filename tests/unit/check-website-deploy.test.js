/** @jest-environment node */
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const {
  checkDownloadLinks,
  compareDeployment,
  expectedHeaders,
  listFiles,
  main,
  servedPath,
} = require('../../scripts/check-website-deploy.cjs');
const { writeDownloadLinks } = require('../../scripts/write-download-links.cjs');

const HEADERS = [{ key: 'X-Content-Type-Options', value: 'nosniff' }];
const ASSET_CACHE = 'public, max-age=86400';
// The site-wide rule, and one for a part of the site only, as website/vercel.json has.
const WITH_ASSET_RULE = JSON.stringify({
  headers: [
    { source: '/(.*)', headers: HEADERS },
    { source: '/assets/(.*)', headers: [{ key: 'Cache-Control', value: ASSET_CACHE }] },
  ],
});

function makeSite(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-site-'));
  const all = {
    'index.html': '<h1>home</h1>',
    'privacy.html': '<h1>privacy</h1>',
    'site.js': 'export {};',
    'assets/icon.png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    'vercel.json': JSON.stringify({ headers: [{ source: '/(.*)', headers: HEADERS }] }),
    '.gitignore': '.vercel',
    ...files,
  };
  for (const [file, content] of Object.entries(all)) {
    const target = path.join(dir, ...file.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return dir;
}

// Serves a directory the way the host does: clean URLs, and the configured headers.
function serve(dir, { headers = true, assetCache = true } = {}) {
  const server = http.createServer((request, response) => {
    let pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/') pathname = '/index';
    const candidates = [pathname, `${pathname}.html`].map((entry) =>
      path.join(dir, ...entry.split('/'))
    );
    const file = candidates.find((entry) => fs.existsSync(entry) && fs.statSync(entry).isFile());
    if (!file || /vercel\.json$/.test(file)) {
      const notFound = path.join(dir, '404.html');
      response.writeHead(404);
      response.end(fs.existsSync(notFound) ? fs.readFileSync(notFound) : 'not found');
      return;
    }
    const sent = headers ? { 'x-content-type-options': 'nosniff' } : {};
    if (assetCache && pathname.startsWith('/assets/')) sent['cache-control'] = ASSET_CACHE;
    response.writeHead(200, sent);
    response.end(fs.readFileSync(file));
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` })
    )
  );
}

describe('check-website-deploy', () => {
  let servers = [];
  afterEach(async () => {
    await Promise.all(servers.map(({ server }) => new Promise((resolve) => server.close(resolve))));
    servers = [];
  });
  const start = async (...args) => {
    const started = await serve(...args);
    servers.push(started);
    return started.baseUrl;
  };

  it('maps files to the paths the host serves', () => {
    expect(servedPath('index.html')).toBe('/');
    expect(servedPath('privacy.html')).toBe('/privacy');
    expect(servedPath('site.js')).toBe('/site.js');
    expect(servedPath('assets/icon.png')).toBe('/assets/icon.png');
    // The not-found page is what an address without a file answers, so it is checked at one.
    expect(servedPath('404.html')).toBe('/deploy-check-missing-page');
  });

  it('expects the not-found page with a 404 status at an address that has no file', async () => {
    const dir = makeSite({ '404.html': '<h1>Page not found</h1>' });
    expect(await compareDeployment({ baseUrl: await start(dir), siteDir: dir })).toEqual([]);
    // A host that still answers with its own plain 404 is caught.
    const old = makeSite();
    const problems = await compareDeployment({ baseUrl: await start(old), siteDir: dir });
    expect(problems).toEqual([
      expect.stringMatching(/deploy-check-missing-page: differs from website\/404\.html/),
    ]);
  });

  it('lists what the host serves, with forward slashes, and not its configuration', () => {
    expect(listFiles(makeSite())).toEqual([
      'assets/icon.png',
      'index.html',
      'privacy.html',
      'site.js',
    ]);
  });

  it('reads the headers every page must carry from vercel.json', () => {
    expect(expectedHeaders(makeSite())).toEqual({ 'x-content-type-options': 'nosniff' });
  });

  it('finds nothing wrong with a deployment that matches', async () => {
    const dir = makeSite();
    expect(await compareDeployment({ baseUrl: await start(dir), siteDir: dir })).toEqual([]);
  });

  it('names a page that is out of date, and one that is missing', async () => {
    const deployed = makeSite();
    const checkout = makeSite({
      'index.html': '<h1>new home</h1>',
      'terms.html': '<h1>terms</h1>',
    });
    const problems = await compareDeployment({
      baseUrl: await start(deployed),
      siteDir: checkout,
    });
    expect(problems).toEqual([
      expect.stringMatching(/\/: differs from website\/index\.html/),
      expect.stringMatching(/\/terms: HTTP 404/),
    ]);
  });

  it('notices a deployment that dropped the configured headers', async () => {
    const dir = makeSite();
    const problems = await compareDeployment({
      baseUrl: await start(dir, { headers: false }),
      siteDir: dir,
    });
    expect(problems).toEqual([expect.stringMatching(/x-content-type-options/)]);
  });

  it('holds each path to the header rules that cover it, not only the site-wide one', async () => {
    const dir = makeSite({ 'vercel.json': WITH_ASSET_RULE });
    expect(expectedHeaders(dir, '/assets/icon.png')).toEqual({
      'x-content-type-options': 'nosniff',
      'cache-control': ASSET_CACHE,
    });
    expect(expectedHeaders(dir, '/privacy')).toEqual({ 'x-content-type-options': 'nosniff' });

    expect(await compareDeployment({ baseUrl: await start(dir), siteDir: dir })).toEqual([]);
    // A deployment that kept the site-wide headers but lost the asset cache rule is caught.
    const problems = await compareDeployment({
      baseUrl: await start(dir, { assetCache: false }),
      siteDir: dir,
    });
    expect(problems).toEqual([expect.stringMatching(/cache-control .* on \/assets\/icon\.png$/)]);
  });

  it('reports a body that fails part way as a problem to retry, not an error', async () => {
    const dir = makeSite();
    const problems = await compareDeployment({
      baseUrl: 'http://example.test',
      siteDir: dir,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'x-content-type-options': 'nosniff' }),
        arrayBuffer: () => Promise.reject(new Error('socket hang up')),
      }),
    });
    expect(problems).toHaveLength(listFiles(dir).length);
    expect(problems.every((problem) => problem.endsWith('socket hang up'))).toBe(true);
  });

  it('reports a site that cannot be reached instead of throwing', async () => {
    const dir = makeSite();
    const problems = await compareDeployment({
      baseUrl: 'http://127.0.0.1:1',
      siteDir: dir,
      fetchImpl: () => Promise.reject(new Error('connect ECONNREFUSED')),
    });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toMatch(/ECONNREFUSED/);
  });

  it('checks the repository website against its own configuration', () => {
    const site = path.resolve(__dirname, '../../website');
    expect(listFiles(site)).toEqual(
      expect.arrayContaining(['index.html', 'site.js', 'robots.txt'])
    );
    expect(expectedHeaders(site)['content-security-policy']).toContain("script-src 'self'");
  });
});

describe('the download links of the page', () => {
  const REPO = 'Robertg761/HA-Desktop-Widget';
  const page = fs.readFileSync(path.resolve(__dirname, '../../website/download.html'), 'utf8');
  const NAMES = ['win-x64-Setup.exe', 'universal.dmg', 'linux-amd64.deb', 'linux-x86_64.AppImage'];
  /** A stable release as GitHub's API gives one. */
  const github = (version, names = NAMES, size = 110 * 1048576) => ({
    tag_name: `v${version}`,
    draft: false,
    prerelease: false,
    assets: names.map((suffix) => ({
      name: `HA-Desktop-Widget-${version}-${suffix}`,
      size,
      browser_download_url: `https://github.com/${REPO}/releases/download/v${version}/HA-Desktop-Widget-${version}-${suffix}`,
    })),
  });
  /** The same release as the script that writes the links takes one. */
  const written = (release) => ({
    tag: release.tag_name,
    assets: release.assets.map((a) => ({
      name: a.name,
      size: a.size,
      url: a.browser_download_url,
    })),
  });
  const answering = (release, status = 200) => {
    const requests = [];
    const fetchImpl = async (address, options) => {
      requests.push({ address, options });
      return { ok: status === 200, status, json: async () => release };
    };
    return { fetchImpl, requests };
  };
  const FIX = 'Run `node scripts/write-download-links.cjs`, merge the change and deploy.';
  let dir;
  const check = (html, release, status, token = 'abc') => {
    dir = makeSite({ 'download.html': html });
    const { fetchImpl, requests } = answering(release, status);
    // No waiting between two tries in a test.
    const wait = async () => {};
    return checkDownloadLinks({ siteDir: dir, fetchImpl, token, wait }).then((problems) => ({
      problems,
      requests,
    }));
  };
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it('are fine when they are the files of the latest stable release', async () => {
    const latest = github('4.3.0');
    const { problems, requests } = await check(writeDownloadLinks(page, written(latest)), latest);
    expect(problems).toEqual([]);
    expect(requests).toHaveLength(1);
    expect(requests[0].address).toBe(`https://api.github.com/repos/${REPO}/releases/latest`);
    expect(requests[0].options.headers.Authorization).toBe('Bearer abc');
  });

  it('are behind when a newer release is out, and the check says how to catch up', async () => {
    const { problems } = await check(
      writeDownloadLinks(page, written(github('4.2.1'))),
      github('4.3.0')
    );
    expect(problems).toEqual([
      `website/download.html has the download links of v4.2.1, and the latest stable release is v4.3.0. ${FIX}`,
    ]);
  });

  it('are missing from a page that still sends everyone to the release page', async () => {
    const bare = page.replace(
      /href="https:\/\/github\.com\/[^"]*\/releases\/download\/[^"]*"/g,
      `href="https://github.com/${REPO}/releases/latest"`
    );
    const { problems } = await check(bare, github('4.3.0'));
    expect(problems).toEqual([
      `website/download.html has no download links, and the latest stable release is v4.3.0. ${FIX}`,
    ]);
  });

  it('are wrong when the release has a file, or a size, the page does not', async () => {
    const before = writeDownloadLinks(page, written(github('4.3.0')));
    const gained = github('4.3.0', [...NAMES, 'linux-x86_64.rpm']);
    expect((await check(before, gained)).problems).toEqual([
      `website/download.html: its download links are not what v4.3.0 has (a file, a size, or a link kept out of sight differs). ${FIX}`,
    ]);
    fs.rmSync(dir, { recursive: true, force: true });
    const resized = github('4.3.0', NAMES, 99 * 1048576);
    expect((await check(before, resized)).problems).toHaveLength(1);
  });

  it('cannot be checked while GitHub does not answer, which is a problem to retry', async () => {
    const current = writeDownloadLinks(page, written(github('4.3.0')));
    const { problems, requests } = await check(current, {}, 403);
    expect(problems).toEqual([
      `website/download.html: could not check its download links: GitHub answered 403 for https://api.github.com/repos/${REPO}/releases/latest`,
    ]);
    // One failed answer is not the page being behind: GitHub was asked three times first.
    expect(requests).toHaveLength(3);
    expect(requests[0].options.signal).toBeInstanceOf(AbortSignal);
  });

  it('say that a token lifts the limit when GitHub refuses a request made without one', async () => {
    const current = writeDownloadLinks(page, written(github('4.3.0')));
    const { problems } = await check(current, {}, 403, '');
    expect(problems[0]).toMatch(/GitHub answered 403 for .* \(set GH_TOKEN for a higher limit\)$/);
  });

  it('are checked after one answer that failed, when the next one comes', async () => {
    const latest = github('4.3.0');
    dir = makeSite({ 'download.html': writeDownloadLinks(page, written(latest)) });
    let asked = 0;
    const fetchImpl = async () => {
      asked += 1;
      if (asked === 1) throw new Error('socket hang up');
      return { ok: true, status: 200, json: async () => latest };
    };
    const waits = [];
    const wait = async (ms) => waits.push(ms);
    expect(await checkDownloadLinks({ siteDir: dir, fetchImpl, wait })).toEqual([]);
    expect([asked, waits]).toEqual([2, [5000]]);
  });

  it('are reported, not thrown, when the page is not one the links can be read from', async () => {
    const { problems } = await check(
      '<main><a data-asset="mac-pkg" href="#">x</a></main>',
      github('4.3.0')
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^website\/download\.html: /);
  });

  describe('in a run of the whole check', () => {
    let server;
    afterEach(() => new Promise((resolve) => (server ? server.close(resolve) : resolve())));
    // The check as the workflow runs it: the site from a local server, GitHub from `release`.
    const run = async ({ deployed, release, argv = [], onWait = () => {} }) => {
      const started = await serve(deployed);
      server = started.server;
      const asked = [];
      const fetchImpl = (address, options) => {
        if (!String(address).startsWith('https://api.github.com/')) return fetch(address, options);
        asked.push(address);
        return Promise.resolve({ ok: true, status: 200, json: async () => release });
      };
      const out = [];
      const waits = [];
      const code = await main(
        ['--url', started.baseUrl, ...argv],
        { GH_TOKEN: 'abc' },
        {
          fetchImpl,
          siteDir: dir,
          wait: async (ms) => {
            waits.push(ms);
            onWait();
          },
          log: (line) => out.push(line),
          fail: (line) => out.push(line),
        }
      );
      return { code, out, asked, waits, baseUrl: started.baseUrl };
    };

    it('pass when the site matches and its links are the latest release’s', async () => {
      const latest = github('4.3.0');
      dir = makeSite({ 'download.html': writeDownloadLinks(page, written(latest)) });
      const { code, out, baseUrl } = await run({ deployed: dir, release: latest });
      expect(code).toBe(0);
      expect(out).toEqual([
        `${baseUrl} matches website/, and its download links are the latest release's.`,
      ]);
    });

    // Waiting is for a deploy. No deploy changes what the checkout's page says.
    it('fail at once when they are behind, under a heading of their own', async () => {
      dir = makeSite({ 'download.html': writeDownloadLinks(page, written(github('4.2.1'))) });
      const { code, out, asked, waits, baseUrl } = await run({
        deployed: dir,
        release: github('4.3.0'),
        argv: ['--wait', '1800'],
      });
      expect(code).toBe(1);
      expect(waits).toEqual([]);
      expect(asked).toHaveLength(1);
      expect(out).toEqual([
        `${baseUrl} matches website/.`,
        'The download links of website/download.html are not current:',
        `- website/download.html has the download links of v4.2.1, and the latest stable release is v4.3.0. ${FIX}`,
      ]);
    });

    it('ask GitHub once, however long the wait for a deploy', async () => {
      const latest = github('4.3.0');
      const current = writeDownloadLinks(page, written(latest));
      dir = makeSite({ 'download.html': current, 'index.html': '<h1>new home</h1>' });
      // The site still serves the home page from before, until the deploy lands during the wait.
      const live = makeSite({ 'download.html': current });
      const land = () =>
        fs.copyFileSync(path.join(dir, 'index.html'), path.join(live, 'index.html'));
      try {
        const { code, out, asked, waits } = await run({
          deployed: live,
          release: latest,
          argv: ['--wait', '1800'],
          onWait: land,
        });
        expect(code).toBe(0);
        expect(waits).toEqual([15000]);
        expect(asked).toHaveLength(1);
        expect(out[0]).toBe('1 difference(s); checking again in 15 s.');
      } finally {
        fs.rmSync(live, { recursive: true, force: true });
      }
    });
  });
});

describe('the Website deploy check workflow', () => {
  const workflow = fs.readFileSync(
    path.resolve(__dirname, '../../.github/workflows/website-deploy-check.yml'),
    'utf8'
  );
  const triggers = workflow.slice(workflow.indexOf('\non:'), workflow.indexOf('\npermissions:'));

  // The site is deployed by hand, so a check that also has to be started by hand never catches
  // the deploy someone forgot.
  test('runs by itself after a website change on main and once a day', () => {
    expect(triggers).toMatch(/push:\n\s+branches: \[main\]\n\s+paths:\n\s+- 'website\/\*\*'/);
    // And after a change to what checks the download page's links.
    expect(triggers).toContain("- 'scripts/write-download-links.cjs'");
    expect(triggers).toMatch(/schedule:\n\s+- cron: '\d+ \d+ \* \* \*'/);
    expect(triggers).toContain('workflow_dispatch:');
  });

  // The wait for each event, read from the workflow's own expression so the numbers live there.
  const waitSeconds = (eventName) => {
    const expression = workflow.match(/WAIT_SECONDS: \$\{\{ (.+) \}\}/)[1];
    // GitHub's && and || pick values as JavaScript's do, and its strings are single-quoted.
    const pick = new Function('github', `return ${expression};`);
    return Number(pick({ event_name: eventName }));
  };

  test('waits for a deploy after a push, checks once on schedule, and has time to wait', () => {
    expect(waitSeconds('push')).toBeGreaterThan(waitSeconds('workflow_dispatch'));
    expect(waitSeconds('workflow_dispatch')).toBeGreaterThan(0);
    expect(waitSeconds('schedule')).toBe(0);
    expect(workflow).toContain('run: node scripts/check-website-deploy.cjs --wait "$WAIT_SECONDS"');
    // The longest wait, plus five minutes for the comparison itself.
    const timeout = Number(workflow.match(/timeout-minutes: (\d+)/)[1]);
    expect(timeout * 60).toBeGreaterThanOrEqual(waitSeconds('push') + 5 * 60);
    // The latest release is read with the run's own token, which GitHub does not ration as it
    // does a runner's shared address.
    expect(workflow).toContain('GH_TOKEN: ${{ github.token }}');
    // A daily run must not cancel a push run that is still waiting for its deploy.
    expect(workflow).toContain('group: website-deploy-check-${{ github.event_name }}');
  });
});
