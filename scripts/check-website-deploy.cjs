#!/usr/bin/env node
/**
 * Compares the deployed website with website/ in this checkout.
 *
 * The site is published by hand with the Vercel CLI, from an export of main's website/ (see
 * "Publishing the website" in docs/RELEASING.md). It is not deployed by GitHub, and for a week
 * the live pages still described features the app did not have because no one had deployed the
 * changes. Every file is fetched from the site (pages without their .html, as the host's clean
 * URLs serve them) and compared byte for byte, and each file's response headers are compared with
 * the vercel.json rules for its path, so a deployment that skipped the configuration shows up as
 * well.
 *
 * The download page carries the address of each file of the latest stable release
 * (scripts/write-download-links.cjs writes them in when a release is recorded on main). They are
 * checked against the release GitHub calls the latest, so a release whose links never reached the
 * page shows up here too, and not as visitors sent to last month's installer.
 *
 * Usage: node scripts/check-website-deploy.cjs [--url https://hadesktopwidget.com] [--wait 600]
 *   --url   the site to check (default: the production site)
 *   --wait  keep checking every 15 seconds for up to this many seconds, for a deploy that is still
 *           finishing (default: check once)
 *   GH_TOKEN or GITHUB_TOKEN, when set, is sent to the GitHub API (higher rate limit).
 * Needs Node 18+ (global fetch). Exits 1 when anything differs.
 */

const fs = require('fs');
const path = require('path');
const {
  fetchLatestRelease,
  writeDownloadLinks,
  writtenDownloadLinks,
} = require('./write-download-links.cjs');

const DEFAULT_URL = 'https://hadesktopwidget.com';
const POLL_MS = 15 * 1000;
// How often GitHub is asked for the latest release before the links count as unchecked.
const LATEST_TRIES = 3;
const LATEST_RETRY_MS = 5 * 1000;
// A stalled request must not hold up the whole comparison.
const REQUEST_TIMEOUT_MS = 30 * 1000;
const request = () => ({ cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
// Files of website/ the host does not serve.
const NOT_SERVED = new Set(['vercel.json', '.gitignore']);
// The page the host answers with, and a 404 status, for an address that has no file. It is checked
// at such an address, since requesting /404 itself says nothing about what visitors see.
const NOT_FOUND_PAGE = '404.html';
const MISSING_PATH = '/deploy-check-missing-page';

function listFiles(dir, base = dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return listFiles(full, base);
      return [path.relative(base, full).split(path.sep).join('/')];
    })
    .filter((file) => !NOT_SERVED.has(file))
    .sort();
}

/** The path a file is served at: index.html is the root, other pages lose their extension. */
function servedPath(file) {
  if (file === 'index.html') return '/';
  if (file === NOT_FOUND_PAGE) return MISSING_PATH;
  if (file.endsWith('.html')) return `/${file.slice(0, -'.html'.length)}`;
  return `/${file}`;
}

/** A vercel.json source as a pattern. The configuration only uses literal paths and (.*) groups. */
function sourcePattern(source) {
  const escaped = source
    .split('(.*)')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}$`);
}

function readHeaderRules(siteDir) {
  const config = JSON.parse(fs.readFileSync(path.join(siteDir, 'vercel.json'), 'utf8'));
  return (config.headers || []).map((rule) => ({
    pattern: sourcePattern(rule.source),
    headers: rule.headers || [],
  }));
}

/** The headers a path must carry: those of every rule whose source matches it, later rules last. */
function headersFor(rules, urlPath) {
  const expected = {};
  for (const rule of rules) {
    if (!rule.pattern.test(urlPath)) continue;
    for (const { key, value } of rule.headers) expected[key.toLowerCase()] = value;
  }
  return expected;
}

/** The headers vercel.json sets for a served path (the root by default). */
function expectedHeaders(siteDir, urlPath = '/') {
  return headersFor(readHeaderRules(siteDir), urlPath);
}

/**
 * @param {{baseUrl: string, siteDir: string, fetchImpl?: typeof fetch}} options
 * @returns {Promise<string[]>} What differs, one line each; empty when the deployment matches.
 */
async function compareDeployment({ baseUrl, siteDir, fetchImpl = fetch }) {
  const problems = [];
  const root = baseUrl.replace(/\/+$/, '');
  const rules = readHeaderRules(siteDir);
  // Every file is checked against the header rules that cover its path, so a rule for one part of
  // the site (the cache lifetime of /assets) is held to it too. A header the host left out is
  // usually missing everywhere, so it is reported once, with the paths it is missing on.
  const headerMisses = new Map();
  for (const file of listFiles(siteDir)) {
    const urlPath = servedPath(file);
    const url = root + urlPath;
    const notFoundPage = file === NOT_FOUND_PAGE;
    let response;
    let deployed;
    try {
      response = await fetchImpl(url, request());
      // Reading the body can fail after the headers arrived (a reset or a stall); that is a
      // problem to retry like any other, not the end of the check.
      const expected = notFoundPage ? response.status === 404 : response.ok;
      if (expected) deployed = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      problems.push(`${url}: ${error.message}`);
      continue;
    }
    if (!deployed) {
      problems.push(`${url}: HTTP ${response.status}${notFoundPage ? ', expected 404' : ''}`);
      continue;
    }
    if (!deployed.equals(fs.readFileSync(path.join(siteDir, file)))) {
      problems.push(`${url}: differs from website/${file}`);
    }
    // The configured headers are held to the files themselves, not to the not-found answer.
    if (notFoundPage) continue;
    for (const [key, value] of Object.entries(headersFor(rules, urlPath))) {
      if (response.headers.get(key) === value) continue;
      if (!headerMisses.has(key)) headerMisses.set(key, []);
      headerMisses.get(key).push(urlPath);
    }
  }
  for (const [key, paths] of headerMisses) {
    const shown = paths.slice(0, 3).join(', ');
    const more = paths.length > 3 ? ` and ${paths.length - 3} more` : '';
    problems.push(`response header ${key} is not what vercel.json sets, on ${shown}${more}`);
  }
  return problems;
}

/**
 * Whether website/download.html carries the files of the latest stable release. The deployed page
 * is compared with that file byte for byte above, so this holds for the live page as well.
 * @param {object} options
 * @param {string} options.siteDir
 * @param {typeof fetch} [options.fetchImpl]
 * @param {string} [options.token]
 * @param {string} [options.repo]
 * @param {(ms: number) => Promise<void>} [options.wait] Waits before asking GitHub again.
 * @returns {Promise<string[]>} What is wrong, one line each; empty when the links are current.
 */
async function checkDownloadLinks({
  siteDir,
  fetchImpl = fetch,
  token = '',
  repo,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const page = fs.readFileSync(path.join(siteDir, 'download.html'), 'utf8');
  const fix = 'Run `node scripts/write-download-links.cjs`, merge the change and deploy.';
  let release;
  // One answer that fails is not a page that is behind: asked a few times before saying so.
  for (let tries = 1; !release; tries += 1) {
    try {
      release = await fetchLatestRelease({ fetchImpl, token, repo });
    } catch (error) {
      if (tries === LATEST_TRIES) {
        return [`website/download.html: could not check its download links: ${error.message}`];
      }
      await wait(LATEST_RETRY_MS);
    }
  }
  try {
    const written = writtenDownloadLinks(page, repo);
    if (writeDownloadLinks(page, release, repo) === page) return [];
    if (written.tag !== release.tag) {
      const has = written.tag ? `the download links of ${written.tag}` : 'no download links';
      return [
        `website/download.html has ${has}, and the latest stable release is ${release.tag}. ${fix}`,
      ];
    }
    return [
      `website/download.html: its download links are not what ${release.tag} has (a file, a size, or a link kept out of sight differs). ${fix}`,
    ];
  } catch (error) {
    return [`website/download.html: ${error.message}`];
  }
}

function parseArguments(argv) {
  const options = { baseUrl: DEFAULT_URL, waitSeconds: 0 };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--url') options.baseUrl = argv[(i += 1)];
    else if (argv[i] === '--wait') options.waitSeconds = Number(argv[(i += 1)]);
    else throw new Error(`Unknown argument ${argv[i]}`);
  }
  if (!options.baseUrl || !Number.isFinite(options.waitSeconds) || options.waitSeconds < 0) {
    throw new Error('Usage: check-website-deploy.cjs [--url <site>] [--wait <seconds>]');
  }
  return options;
}

/**
 * Runs the check and prints what it found.
 * @param {string[]} [argv]
 * @param {NodeJS.ProcessEnv} [env]
 * @param {object} [seams] For tests.
 * @param {typeof fetch} [seams.fetchImpl]
 * @param {string} [seams.siteDir]
 * @param {(ms: number) => Promise<void>} [seams.wait] Waits between two looks at the site.
 * @param {(line: string) => void} [seams.log]
 * @param {(line: string) => void} [seams.fail]
 * @returns {Promise<number>} The exit code: 0 when the site and its download links are current.
 */
async function main(
  argv = process.argv.slice(2),
  env = process.env,
  {
    fetchImpl = fetch,
    siteDir = path.resolve(__dirname, '..', 'website'),
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log = console.log,
    fail = console.error,
  } = {}
) {
  const { baseUrl, waitSeconds } = parseArguments(argv);
  // The links are checked against this checkout, which no deploy changes: once, before any wait.
  // Links that are behind are not worth waiting half an hour for a deploy to report.
  const links = await checkDownloadLinks({
    siteDir,
    fetchImpl,
    token: env.GH_TOKEN || env.GITHUB_TOKEN || '',
    repo: env.GITHUB_REPOSITORY || undefined,
  });
  const deadline = links.length ? 0 : Date.now() + waitSeconds * 1000;
  for (;;) {
    const site = await compareDeployment({ baseUrl, siteDir, fetchImpl });
    if (!site.length && !links.length) {
      log(`${baseUrl} matches website/, and its download links are the latest release's.`);
      return 0;
    }
    if (!site.length || Date.now() + POLL_MS > deadline) {
      if (site.length) {
        fail(`${baseUrl} does not match website/:`);
        site.forEach((problem) => fail(`- ${problem}`));
      } else {
        log(`${baseUrl} matches website/.`);
      }
      if (links.length) {
        fail('The download links of website/download.html are not current:');
        links.forEach((problem) => fail(`- ${problem}`));
      }
      return 1;
    }
    log(`${site.length} difference(s); checking again in ${POLL_MS / 1000} s.`);
    await wait(POLL_MS);
  }
}

if (require.main === module) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
}

module.exports = {
  checkDownloadLinks,
  main,
  compareDeployment,
  expectedHeaders,
  listFiles,
  servedPath,
  sourcePattern,
};
