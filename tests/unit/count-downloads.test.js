/** @jest-environment node */
const fs = require('fs');
const path = require('path');
const {
  countPackageDownloads,
  fetchDownloadCount,
  formatDownloadsFile,
  main,
} = require('../../scripts/count-downloads.cjs');
const os = require('os');

const pkg = (name, count) => ({ name, download_count: count });
const release = (assets, extra = {}) => ({ draft: false, assets, ...extra });
const page = (n, count) =>
  Array.from({ length: n }, () =>
    release([pkg('HA-x64-Setup.exe', count), pkg('latest.yml', 9999)])
  );

function answering(pages) {
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, options });
    const number = Number(new URL(url).searchParams.get('page'));
    const body = pages[number - 1];
    return body === undefined
      ? { ok: false, status: 403, json: async () => ({}) }
      : { ok: true, json: async () => body };
  };
  return { fetchImpl, requests };
}

describe('counting downloads for the home page', () => {
  test('counts the app packages only, not update metadata, and skips drafts', () => {
    expect(
      countPackageDownloads([
        release([
          pkg('HA Desktop Widget-4.2.1-win-x64-Setup.exe', 10),
          pkg('HA Desktop Widget-4.2.1-win-x64-Portable.exe', 2),
          pkg('HA Desktop Widget-4.2.1.dmg', 3),
          pkg('HA Desktop Widget-4.2.1-mac.zip', 4),
          pkg('HA Desktop Widget-4.2.1-linux-x86_64.AppImage', 5),
          pkg('home-assistant-widget_4.2.1_amd64.deb', 6),
          pkg('HA-Desktop-Widget-4.3.0-linux-x86_64.rpm', 7),
          // The Linux files for 64-bit ARM, and their update manifest, which is not a download.
          pkg('HA-Desktop-Widget-4.3.0-linux-arm64.AppImage', 20),
          pkg('HA-Desktop-Widget-4.3.0-linux-arm64.deb', 30),
          pkg('HA-Desktop-Widget-4.3.0-linux-aarch64.rpm', 40),
          pkg('latest-linux-arm64.yml', 1000),
          // The installer for Windows on Arm, and its blockmap, which is not a download.
          pkg('HA-Desktop-Widget-4.3.0-win-arm64-Setup.exe', 200),
          pkg('HA-Desktop-Widget-4.3.0-win-arm64-Setup.exe.blockmap', 1000),
          pkg('latest.yml', 1000),
          pkg('HA Desktop Widget-4.2.1-win-x64-Setup.exe.blockmap', 1000),
          pkg('SHA256SUMS', 1000),
        ]),
        release([pkg('x-Setup.exe', 500)], { draft: true }),
      ])
    ).toBe(327);
    expect(countPackageDownloads(null)).toBe(0);
  });

  test('reads every page while they come back full', async () => {
    const { fetchImpl, requests } = answering([page(100, 10), page(18, 10)]);
    await expect(fetchDownloadCount({ fetchImpl, token: 'abc' })).resolves.toBe(1180);
    expect(requests).toHaveLength(2);
    expect(requests[0].url).toBe(
      'https://api.github.com/repos/Robertg761/HA-Desktop-Widget/releases?per_page=100&page=1'
    );
    expect(requests[0].options.headers.Authorization).toBe('Bearer abc');
  });

  test('fails rather than write a count it could not finish', async () => {
    const { fetchImpl } = answering([page(100, 10)]);
    await expect(fetchDownloadCount({ fetchImpl })).rejects.toThrow('GitHub answered 403');
  });

  test('counts the repository Actions names, and writes nothing when it cannot count', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downloads-'));
    const target = path.join(dir, 'downloads.json');
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const fork = answering([page(3, 5)]);
      await main([target], { GITHUB_REPOSITORY: 'someone/fork' }, fork.fetchImpl);
      expect(fork.requests[0].url).toContain('/repos/someone/fork/releases');
      expect(JSON.parse(fs.readFileSync(target, 'utf8')).downloads).toBe(15);

      const down = answering([]);
      await expect(main([target], {}, down.fetchImpl)).rejects.toThrow('GitHub answered 403');
      expect(down.requests[0].url).toContain('/repos/Robertg761/HA-Desktop-Widget/releases');
      expect(JSON.parse(fs.readFileSync(target, 'utf8')).downloads).toBe(15);
    } finally {
      log.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('writes the count with the day it was taken', () => {
    expect(JSON.parse(formatDownloadsFile(8783, new Date('2026-12-02T10:00:00Z')))).toEqual({
      downloads: 8783,
      countedOn: '2026-12-02',
    });
  });

  test('the site ships a count, and the stable release refreshes it', () => {
    const root = path.resolve(__dirname, '../..');
    const shipped = JSON.parse(fs.readFileSync(path.join(root, 'website/downloads.json'), 'utf8'));
    expect(shipped.downloads).toBeGreaterThan(0);
    const release = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8');
    const syncVersion = release.split('sync-version:')[1];
    expect(syncVersion).toContain('node scripts/count-downloads.cjs website/downloads.json');
    expect(syncVersion).toMatch(/git add [^\n]*\\\n[^\n]*website\/downloads\.json/);
    expect(syncVersion).toContain('GH_TOKEN: ${{ github.token }}');
  });
});
