#!/usr/bin/env node
/**
 * Writes the files of the latest stable release into the download page: each link under "All
 * downloads" gets the address and size of its file. A link for a kind of file the release does
 * not have leads to GitHub's page of the latest release, and the links and rows that wait for a
 * release to have their files (`data-asset-when-released`) stay out of sight until one does.
 *
 * The page used to learn all of that from the GitHub API in each visitor's browser. GitHub answers
 * 60 such requests an hour for an address, so a visitor behind a busy one, or one whose network
 * blocks the API, was sent to the release page to pick from over twenty files. With the links in
 * the page itself the API only refreshes them (website/site.js), and they work without scripts.
 *
 * The release workflow runs this when it records a stable release on main, and the links go live
 * with the next website deploy; the Website deploy check fails while the page is behind the latest
 * release. Until that deploy, a visitor GitHub does not answer gets the files of the release
 * before. By hand: run it, merge the change, deploy.
 *
 * Usage: node scripts/write-download-links.cjs [website/download.html] [tag]
 *   tag: the release that must be GitHub's latest, such as v4.3.0. The release workflow names the
 *     one it has just published, so that another release's files are never written in its name.
 *   GH_TOKEN or GITHUB_TOKEN, when set, is sent to the API (higher rate limit).
 *   GITHUB_REPOSITORY (set in Actions) names the repository; this one when it is unset.
 * Exits 1, leaving the page as it was, when GitHub cannot be read, its latest release is not the
 * one named or has none of the page's files, or the page is not written the way this script
 * expects.
 */

const fs = require('fs');
const path = require('path');
const { describeReleaseFile } = require('./release-file-table.cjs');

const DEFAULT_REPO = 'Robertg761/HA-Desktop-Widget';

/**
 * The file behind each link of the page: the page's name for it (the `data-asset` of the link,
 * which website/site.js reads too) and the kind of release file it is
 * (scripts/release-file-table.cjs).
 */
const LINK_KINDS = {
  'win-setup': 'win-x64-setup',
  'win-portable': 'win-x64-portable',
  'win-arm64-setup': 'win-arm64-setup',
  'mac-dmg': 'mac-dmg',
  'mac-zip': 'mac-zip',
  'linux-deb': 'linux-x64-deb',
  'linux-appimage': 'linux-x64-appimage',
  'linux-rpm': 'linux-x64-rpm',
  'linux-arm64-deb': 'linux-arm64-deb',
  'linux-arm64-appimage': 'linux-arm64-appimage',
  'linux-arm64-rpm': 'linux-arm64-rpm',
};

// A repository's name goes into the page's links, so it has to be one and nothing more.
const REPO_NAME = /^[\w.-]+\/[\w.-]+$/;
function checkedRepo(repo) {
  if (!REPO_NAME.test(String(repo))) throw new Error(`Not the name of a repository: ${repo}`);
  return repo;
}

const REQUEST_TIMEOUT_MS = 20 * 1000;
// GitHub can take a moment to name a release it has just published as its latest.
const LATEST_TRIES = 4;
const LATEST_WAIT_MS = 10 * 1000;

/** As website/site.js gives sizes. */
const formatSize = (bytes) => `${Math.round(bytes / 1048576)} MB`;

/** Where a link leads while the release has no file for it: GitHub's page of the latest release. */
const releasePage = (repo) => `https://github.com/${repo}/releases/latest`;
const downloadPrefix = (repo) => `https://github.com/${repo}/releases/download/`;

// A download link as the page writes one. Anything else in the tag is not this script's to keep
// or drop, so a link written another way stops the run: one whose tag starts differently is not
// matched here at all, and is caught by counting (see `countMarks`).
const LINK = /<a data-asset="([^"]*)"([^>]*)>([\s\S]*?)<\/a>/g;
const LINK_ATTRIBUTES = /^( data-asset-when-released)?( hidden)? href="([^"]*)"$/;
const SIZE = /<span class="dl-size" data-size(?: hidden)?>[^<]*<\/span>/;
// A row of links that shows only once a release has one of its files.
const WAITING_ROW = /(<li data-os="[^"]*" data-asset-when-released)( hidden)?(>)([\s\S]*?<\/li>)/g;

/** How often the page says `data-asset=` and `data-asset-when-released`, however it is written. */
const countMarks = (html) => ({
  links: (html.match(/\bdata-asset\s*=/g) || []).length,
  waiting: (html.match(/\bdata-asset-when-released\b/g) || []).length,
});

/**
 * The file of `release` for each link of the page.
 * @param {{tag: string, assets: {name: string, size: number, url: string}[]}} release
 * @param {string} repo owner/name.
 * @returns {Map<string, {name: string, size: number, url: string}>} By the page's name for it.
 * @throws When the release is not a stable one of `repo`, or has two files for one link.
 */
function filesForLinks(release, repo = DEFAULT_REPO) {
  checkedRepo(repo);
  if (!/^v\d+\.\d+\.\d+$/.test(String(release?.tag))) {
    throw new Error(`Not the tag of a stable release: ${release?.tag}`);
  }
  const prefix = `${downloadPrefix(repo)}${release.tag}/`;
  const files = new Map();
  for (const [key, kind] of Object.entries(LINK_KINDS)) {
    const found = release.assets.filter((asset) => describeReleaseFile(asset.name)?.kind === kind);
    if (found.length > 1) {
      throw new Error(
        `${release.tag} has ${found.length} files for one link: ${found.map((a) => a.name).join(', ')}`
      );
    }
    if (found.length === 0) continue;
    const [file] = found;
    if (file.url !== prefix + encodeURIComponent(file.name)) {
      throw new Error(`Not the address of ${file.name} in ${release.tag}: ${file.url}`);
    }
    files.set(key, file);
  }
  // A release made by hand may be published before its files are uploaded. Writing it would take
  // every direct link off the page.
  if (files.size === 0) throw new Error(`${release.tag} has none of the page's files.`);
  return files;
}

/**
 * `html` (the download page) with the files of `release` behind its links.
 * @throws When the page has a download link this script does not know or cannot read, or none.
 */
function writeDownloadLinks(html, release, repo = DEFAULT_REPO) {
  const files = filesForLinks(release, repo);
  const seen = new Set();
  let linksWritten = 0;
  let waitingHandled = 0;
  const writeLinks = (text) =>
    text.replace(LINK, (whole, key, attributes, content) => {
      if (!LINK_KINDS[key])
        throw new Error(`The page has a download link of a kind unknown here: ${key}`);
      const written = LINK_ATTRIBUTES.exec(attributes);
      if (!written) throw new Error(`The ${key} link is not written as expected: ${whole}`);
      if (!SIZE.test(content))
        throw new Error(`The ${key} link has no place for its size: ${whole}`);
      seen.add(key);
      linksWritten += 1;
      const file = files.get(key);
      // A link of its own that waits for a release to have its file.
      const waits = written[1] || '';
      if (waits) waitingHandled += 1;
      const hidden = waits && !file ? ' hidden' : '';
      const href = file ? file.url : releasePage(repo);
      const size =
        file && file.size > 0
          ? `<span class="dl-size" data-size>${formatSize(file.size)}</span>`
          : '<span class="dl-size" data-size hidden></span>';
      return `<a data-asset="${key}"${waits}${hidden} href="${href}">${content.replace(SIZE, size)}</a>`;
    });
  const rows = html.replace(WAITING_ROW, (whole, start, wasHidden, end, rest) => {
    const keys = [...rest.matchAll(LINK)].map((link) => link[1]);
    waitingHandled += 1;
    return `${start}${keys.some((key) => files.has(key)) ? '' : ' hidden'}${end}${rest}`;
  });
  const out = writeLinks(rows);
  if (seen.size === 0) throw new Error('The page has no download links.');
  const missing = Object.keys(LINK_KINDS).filter((key) => !seen.has(key));
  if (missing.length > 0) throw new Error(`The page has no link for: ${missing.join(', ')}`);
  // A link or row written in a way the patterns above pass over (another attribute first, single
  // quotes) would keep the address of an earlier release, and website/site.js would still read it.
  const marks = countMarks(html);
  if (marks.links !== linksWritten || marks.waiting !== waitingHandled) {
    throw new Error(
      `The page has ${marks.links} download links and ${marks.waiting} marks of one that waits for a release; ${linksWritten} and ${waitingHandled} are written the way this script reads them.`
    );
  }
  return out;
}

/**
 * What the page's links say now.
 * @returns {{tag: string|null, links: {key: string, url: string, name: string}[]}} The release the
 *   links lead to (null when none leads to a file), and each link that leads to a file.
 * @throws When the links lead to files of more than one release.
 */
function writtenDownloadLinks(html, repo = DEFAULT_REPO) {
  const prefix = downloadPrefix(checkedRepo(repo));
  const links = [];
  const tags = new Set();
  for (const [, key, attributes] of html.matchAll(LINK)) {
    const url = LINK_ATTRIBUTES.exec(attributes)?.[3] || '';
    if (!url.startsWith(prefix)) continue;
    const [tag, name, ...more] = url.slice(prefix.length).split('/');
    if (!tag || !name || more.length > 0)
      throw new Error(`Not the address of a release file: ${url}`);
    tags.add(tag);
    links.push({ key, url, name: decodeURIComponent(name) });
  }
  if (tags.size > 1) {
    throw new Error(
      `The page's download links are of more than one release: ${[...tags].join(', ')}`
    );
  }
  return { tag: [...tags][0] || null, links };
}

/**
 * The latest stable release of `repo`, as GitHub has it.
 * @param {object} [options]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} [options.token] A GitHub token, for the higher rate limit; none when empty.
 * @param {string} [options.repo] owner/name.
 * @returns {Promise<{tag: string, assets: {name: string, size: number, url: string}[]}>}
 * @throws When GitHub answers with an error or with something that is not a published release.
 */
async function fetchLatestRelease({ fetchImpl = fetch, token = '', repo = DEFAULT_REPO } = {}) {
  const url = `https://api.github.com/repos/${checkedRepo(repo)}/releases/latest`;
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ha-desktop-widget-release',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    // Without a token GitHub answers 60 requests an hour for an address.
    const hint =
      !token && [403, 429].includes(response.status) ? ' (set GH_TOKEN for a higher limit)' : '';
    throw new Error(`GitHub answered ${response.status} for ${url}${hint}`);
  }
  const release = await response.json();
  if (
    typeof release?.tag_name !== 'string' ||
    release.draft ||
    release.prerelease ||
    !Array.isArray(release.assets)
  ) {
    throw new Error(
      `GitHub's latest release is not a published stable release: ${release?.tag_name}`
    );
  }
  return {
    tag: release.tag_name,
    assets: release.assets.map((asset) => ({
      name: asset.name,
      size: asset.size,
      url: asset.browser_download_url,
    })),
  };
}

/**
 * Writes the latest release's files into the page; the page is left as it was on any failure.
 * @param {string[]} [argv] The arguments: the page to write (website/download.html by default),
 *   then the tag GitHub's latest release must have (any stable release when left out).
 * @param {NodeJS.ProcessEnv} [env]
 * @param {typeof fetch} [fetchImpl]
 * @param {(ms: number) => Promise<void>} [wait] Waits between two looks at GitHub's latest release.
 * @returns {Promise<void>}
 * @throws When GitHub's latest release is still not the one named after a few looks.
 */
async function main(
  argv = process.argv.slice(2),
  env = process.env,
  fetchImpl = fetch,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
) {
  const target = path.resolve(argv[0] || path.join(__dirname, '..', 'website', 'download.html'));
  const expected = argv[1] || '';
  const repo = env.GITHUB_REPOSITORY || DEFAULT_REPO;
  const ask = () =>
    fetchLatestRelease({ fetchImpl, token: env.GH_TOKEN || env.GITHUB_TOKEN || '', repo });
  let release = await ask();
  for (let tries = 1; expected && release.tag !== expected; tries += 1) {
    if (tries === LATEST_TRIES) {
      throw new Error(`GitHub's latest release is ${release.tag}, not ${expected}.`);
    }
    await wait(LATEST_WAIT_MS);
    release = await ask();
  }
  const before = fs.readFileSync(target, 'utf8');
  const after = writeDownloadLinks(before, release, repo);
  const count = writtenDownloadLinks(after, repo).links.length;
  if (after === before) {
    console.log(`${target} already has the ${count} download links of ${release.tag}.`);
    return;
  }
  fs.writeFileSync(target, after);
  console.log(`${count} download links of ${release.tag} written to ${target}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Could not write the download links: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  LINK_KINDS,
  fetchLatestRelease,
  filesForLinks,
  main,
  writeDownloadLinks,
  writtenDownloadLinks,
};
