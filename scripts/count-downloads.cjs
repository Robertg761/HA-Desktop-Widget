#!/usr/bin/env node
/**
 * Counts downloads of the app's own packages across every release and writes them to
 * website/downloads.json, the file behind the "7,100+ downloads" line on the home page.
 *
 * The home page used to count them in each visitor's browser, which meant fetching every release
 * from the GitHub API (about 3 MB of JSON and a growing number of the 60 requests an hour GitHub
 * allows a visitor's address). The release workflow runs this instead when it records a stable
 * release on main, and the number goes live with the next website deploy. It is shown rounded
 * down, so it stays true until then.
 *
 * Usage: node scripts/count-downloads.cjs [website/downloads.json]
 *   GH_TOKEN or GITHUB_TOKEN, when set, is sent to the API (higher rate limit).
 * Exits 1, leaving the file as it was, when GitHub cannot be read.
 */

const fs = require('fs');
const path = require('path');

const REPO = 'Robertg761/HA-Desktop-Widget';
const PER_PAGE = 100;
const MAX_PAGES = 20;
// Update checks fetch the Windows installer and the AppImage too, so this counts updates as well
// as first installs. Update metadata (latest.yml), blockmaps and checksums are not the app.
const PACKAGE = /(Setup\.exe|Portable\.exe|\.dmg|-mac\.zip|\.AppImage|\.deb)$/;

/** Package downloads in one page of the releases list. Drafts are not public, so they do not count. */
function countPackageDownloads(releases) {
  return (Array.isArray(releases) ? releases : [])
    .filter((release) => !release.draft)
    .flatMap((release) => release.assets || [])
    .filter((asset) => PACKAGE.test(asset.name))
    .reduce((sum, asset) => sum + (asset.download_count || 0), 0);
}

async function fetchDownloadCount({ fetchImpl = fetch, token = '' } = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ha-desktop-widget-release',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const url = `https://api.github.com/repos/${REPO}/releases?per_page=${PER_PAGE}&page=${page}`;
    const response = await fetchImpl(url, { headers });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}`);
    const releases = await response.json();
    total += countPackageDownloads(releases);
    if (!Array.isArray(releases) || releases.length < PER_PAGE) return total;
  }
  // Stopping early would publish a low count as if it were the whole one.
  throw new Error(`More than ${MAX_PAGES * PER_PAGE} releases; raise MAX_PAGES`);
}

/** The file's contents: the count, and the day it was taken. */
function formatDownloadsFile(downloads, now = new Date()) {
  return `${JSON.stringify({ downloads, countedOn: now.toISOString().slice(0, 10) }, null, 2)}\n`;
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const target = path.resolve(argv[0] || path.join(__dirname, '..', 'website', 'downloads.json'));
  const downloads = await fetchDownloadCount({ token: env.GH_TOKEN || env.GITHUB_TOKEN || '' });
  fs.writeFileSync(target, formatDownloadsFile(downloads));
  console.log(`${downloads} package downloads written to ${target}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Could not count downloads: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { countPackageDownloads, fetchDownloadCount, formatDownloadsFile, PACKAGE };
