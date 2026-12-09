#!/usr/bin/env node
// Dependency audit gate for CI.
//
// This replaces a bare `npm audit --audit-level=high`. That command cannot
// express "this advisory has no patched release yet and only reaches a tool
// that never ships in the app", so one unfixable advisory in a lint or build
// tool turned every branch red. Here an advisory can be excused, but only by a
// narrow, dated entry in .github/audit-exceptions.json that stops working the
// moment the situation it describes changes.
//
// The audit job runs this without `npm ci`, so it may only use Node built-ins.
// The release workflow runs it too, after `npm ci`, so a tag cannot ship past an
// advisory that CI would have failed on.

const fs = require('fs');
const path = require('path');
const { isBuiltin } = require('module');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.join(__dirname, '..');
const EXCEPTIONS_FILE = '.github/audit-exceptions.json';
const BLOCKING_SEVERITIES = new Set(['high', 'critical']);
const NPM_TIMEOUT_MS = 60_000;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const GHSA_PATTERN = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i;
const PACKAGE_NAME_PATTERN = /^(?:@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
// Where the app's code lives, for working out which packages it loads: the main
// process, the preload and renderer entries that vite bundles into dist-preload
// and dist-renderer, the code they import, and the panel preview that
// vite.panel.config.js builds. The electron-builder `files` list is read as well,
// so a path added there is scanned without editing this list.
const APP_SOURCES = [
  'main.js',
  'preload.js',
  'renderer.js',
  'profile-sync-core.js',
  'src',
  'packages',
  'preview',
];
const BUILDER_CONFIG = 'electron-builder.yml';
const LOCK_FILE = 'package-lock.json';
const DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];
// Stylesheets are included because vite bundles the ones the app imports, and an
// @import of a package in one loads that package like an import in a script. So
// is HTML: index.html is packed as it is, and it can load a package with an inline
// module script or by pointing a <link> or <script> into node_modules.
const SOURCE_EXTENSIONS = new Set([
  '.js',
  '.cjs',
  '.mjs',
  '.jsx',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.css',
  '.html',
]);
// Only what a build never packs from. A directory named tests or coverage is not
// one of them: electron-builder packs src/**/* whole, so a src/tests ships, and
// the repository's own tests/ is never walked because it is not a root.
const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git']);
const VITE_CONFIG_PATTERN = /^vite(?:\..+)?\.config\.[cm]?[jt]s$/;
// Whitespace and comments, which JavaScript allows between a keyword, a
// parenthesis and the string, and which bundler hints put there on purpose:
// import(/* @vite-ignore */ 'x'). A comment body cannot contain `*/` and a line
// comment runs to the end of its line, so each comment can only be read one way.
// Reading a block comment as lazily as possible instead (`[\s\S]*?`) lets the
// match end it at any later `*/`, and a call with n comments before something
// that is not a string then costs 2^n tries.
const GAP = String.raw`(?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/|\/\/[^\r\n]*(?![^\r\n]))*`;
// A string literal, with the quote in group 1 and the specifier in group 2.
const STRING = String.raw`(['"])([^'"\r\n]+)\1`;
// The same, as the argument of import() or require(), where a template literal
// counts too: rollup resolves import(`x`), with nothing interpolated, like
// import('x'). One that does interpolate still names its package when the name
// comes before the first ${, as in require(`x/${file}`), and packageNameOf()
// drops it otherwise. After `from` or a bare `import` a backtick is not valid
// syntax, and would only match prose such as "runs from `before` days ahead".
const CALL_STRING = String.raw`(['"\`])([^'"\`\r\n]+)\1`;
const SPECIFIER_PATTERNS = [
  // import x from 'y', export * from 'y', and the lines of a multi-line import.
  new RegExp(String.raw`\bfrom${GAP}${STRING}`, 'g'),
  // import 'y'.
  new RegExp(String.raw`\bimport${GAP}${STRING}`, 'g'),
  // import('y').
  new RegExp(String.raw`\bimport${GAP}\(${GAP}${CALL_STRING}`, 'g'),
  // require('y') and require.resolve('y').
  new RegExp(String.raw`\brequire(?:\.resolve)?${GAP}\(${GAP}${CALL_STRING}`, 'g'),
  // @import 'y' and @import url('y') in a stylesheet. Vite tries the file next to
  // the stylesheet first and a package second, so a path without ./ is read as a
  // package here; packageNameOf() drops relative and remote ones.
  new RegExp(String.raw`@import${GAP}(?:url\(${GAP})?${STRING}`, 'g'),
  // @import url(y), which has no quote, so the empty group stands in for it.
  new RegExp(String.raw`@import${GAP}url\(${GAP}()([^'"()\s]+)`, 'g'),
];
// A path into node_modules, such as the <link href="node_modules/x/y.css"> that
// index.html uses to load a package straight from the one electron-builder packs.
// It names the package directly, so unlike a specifier it is not looked up in the
// vite aliases or taken for a Node built-in: node_modules/events is the npm package.
const NODE_MODULES_PATH = /\bnode_modules\/((?:@[\w.~-]+\/)?[\w.~-]+)/g;
const EXCEPTION_FIELDS = [
  'ghsa',
  'package',
  'affectedUpTo',
  'allowedVia',
  'reason',
  'added',
  'expires',
  'blockedBy',
];
const BLOCKER_FIELDS = ['package', 'requires'];
const CARET_RANGE_PATTERN = /^\^(\d+)\.(\d+)\.(\d+)$/;

function normalizeGhsa(value) {
  const match = GHSA_PATTERN.exec(String(value || ''));
  return match ? `GHSA-${match[0].slice(5).toLowerCase()}` : null;
}

function isCalendarDate(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function parseVersion(value) {
  const match = VERSION_PATTERN.exec(String(value || '').trim());
  if (!match) return null;
  return { core: [match[1], match[2], match[3]].map(Number), prerelease: match[4] || null };
}

function comparePrerelease(a, b) {
  // A release sorts after any prerelease of the same version.
  if (!a && !b) return 0;
  if (!a) return 1;
  if (!b) return -1;

  const left = a.split('.');
  const right = b.split('.');
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    if (left[i] === undefined) return -1;
    if (right[i] === undefined) return 1;
    const leftNumeric = /^\d+$/.test(left[i]);
    const rightNumeric = /^\d+$/.test(right[i]);
    if (leftNumeric && rightNumeric) {
      const difference = Number(left[i]) - Number(right[i]);
      if (difference !== 0) return Math.sign(difference);
    } else if (leftNumeric) {
      return -1;
    } else if (rightNumeric) {
      return 1;
    } else if (left[i] !== right[i]) {
      return left[i] < right[i] ? -1 : 1;
    }
  }
  return 0;
}

// Returns -1, 0 or 1. Throws for anything that is not a semver version rather
// than guessing an order. evaluate() checks the registry's answer first and
// reports a malformed one as a problem, so it never reaches this throw.
function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) {
    throw new Error(`Cannot compare versions "${a}" and "${b}".`);
  }
  for (let i = 0; i < 3; i += 1) {
    if (left.core[i] !== right.core[i]) return left.core[i] < right.core[i] ? -1 : 1;
  }
  return comparePrerelease(left.prerelease, right.prerelease);
}

// npm audit writes `via` and `effects` as arrays, but a hand-edited or damaged
// report should be skipped over rather than crash the walk.
function viaOf(entry) {
  return entry && Array.isArray(entry.via) ? entry.via : [];
}

function effectsOf(entry) {
  return entry && Array.isArray(entry.effects) ? entry.effects : [];
}

// A `via` entry that is an object is a root advisory; a string is only a
// pointer to another vulnerable package.
function isBlockingAdvisory(via) {
  return Boolean(via) && typeof via === 'object' && BLOCKING_SEVERITIES.has(via.severity);
}

// Maps each package name to the vulnerable packages that depend on it, which is
// the direction an advisory spreads. `effects` lists them, and a string in `via`
// says the same from the other side: "X has Y in via" means Y has X in effects.
//
// Both sides are read because npm does not always write both. When packages
// depend on each other (app-builder-lib and electron-builder-squirrel-windows do,
// through a peer dependency) npm drops one side of that edge, and which side
// differs by version: npm 10 and 11 leave electron-builder-squirrel-windows with
// no effects at all, npm 12 keeps them. Following `effects` alone would then
// take that package for a top-level one the exception does not allow.
function buildDependents(vulnerabilities) {
  const dependents = new Map();
  const add = (name, dependent) => {
    if (!dependents.has(name)) dependents.set(name, new Set());
    dependents.get(name).add(dependent);
  };

  for (const [name, entry] of Object.entries(vulnerabilities)) {
    for (const dependent of effectsOf(entry)) add(name, dependent);
    for (const via of viaOf(entry)) {
      if (typeof via === 'string') add(via, name);
    }
  }
  return dependents;
}

// Walks `dependents` from the package that carries an advisory up to the
// packages the project depends on directly. Those are what decide whether the
// advisory is dev-only, so the exception lists them rather than the vulnerable
// package. Returns them as `topLevel`, and every package the walk went through,
// the start and the top-level ones included, as `onPath`.
//
// A package counts as top-level when nothing above it is vulnerable (no
// dependents) or when package.json lists it directly. The second rule matters
// when a directly installed package is also a dependency of another one:
// following only the packages without dependents would hide that it reaches the
// advisory itself.
function findTopLevelPackages(vulnerabilities, dependents, start) {
  const seen = new Set([start]);
  const queue = [start];
  const topLevel = new Set();

  while (queue.length > 0) {
    const name = queue.shift();
    const entry = vulnerabilities[name];
    const above = [...(dependents.get(name) || [])];
    if (above.length === 0 || (entry && entry.isDirect === true)) {
      topLevel.add(name);
    }
    for (const next of above) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }

  return { topLevel: [...topLevel].sort(), onPath: [...seen].sort() };
}

// The lock file as a graph of package names: for each name, the names of the
// packages that depend on it (dependencies, optionalDependencies and
// peerDependencies, every installed copy counted), and the names the root
// package.json lists directly. Names are used rather than locations because the
// question is which tools pull a package in, and an extra edge only makes an
// exception stricter.
function buildLockGraph(lock) {
  const packages = (lock && lock.packages) || {};
  const dependents = new Map();
  const direct = new Set();
  const nameAt = (location, entry) => {
    const cut = location.lastIndexOf(NODE_MODULES);
    if (cut !== -1) return location.slice(cut + NODE_MODULES.length);
    return entry && typeof entry.name === 'string' ? entry.name : null;
  };

  for (const [location, entry] of Object.entries(packages)) {
    if (!entry || typeof entry !== 'object') continue;
    const names = new Set();
    for (const field of DEPENDENCY_FIELDS) {
      const value = entry[field];
      if (value && typeof value === 'object') Object.keys(value).forEach((name) => names.add(name));
    }
    if (location === '') {
      const value = entry.devDependencies;
      if (value && typeof value === 'object') Object.keys(value).forEach((name) => names.add(name));
      names.forEach((name) => direct.add(name));
      continue;
    }
    const dependent = nameAt(location, entry);
    if (!dependent) continue;
    for (const name of names) {
      if (!dependents.has(name)) dependents.set(name, new Set());
      dependents.get(name).add(dependent);
    }
  }
  return { dependents, direct };
}

// findTopLevelPackages() over the lock file graph: a package is top-level when the
// root package.json lists it or nothing depends on it.
function findTopLevelInLock(graph, start) {
  const seen = new Set([start]);
  const queue = [start];
  const topLevel = new Set();

  while (queue.length > 0) {
    const name = queue.shift();
    const above = [...(graph.dependents.get(name) || [])];
    if (above.length === 0 || graph.direct.has(name)) topLevel.add(name);
    for (const next of above) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }

  return { topLevel: [...topLevel].sort(), onPath: [...seen].sort() };
}

// Collects the root advisories at a blocking severity. Each one lists the
// top-level packages it reaches, and in `pathPackages` every package between it
// and them, itself included. The vulnerable package is in the app if any of those
// ships, because a package that ships brings the ones it depends on.
//
// npm leaves a vulnerable package without dependents when it decides that the
// package itself can be updated, even when every package that needs it asks for a
// range with no fixed release in it: tar 7 under node-gyp and app-builder-lib,
// whose fix only exists in tar 8, is reported that way. Read alone, the report then
// makes tar look like a top-level package. So when the report names no dependents
// for a package that package.json does not list directly, and `lock` (the parsed
// package-lock.json) is given, the path is read from the lock file instead.
// `dependents` lists the packages that depend on the vulnerable one directly, from
// the lock file when there is one.
function collectAdvisories(report, lock = null) {
  const vulnerabilities = (report && report.vulnerabilities) || {};
  const dependents = buildDependents(vulnerabilities);
  const lockGraph = lock ? buildLockGraph(lock) : null;
  const advisories = new Map();

  for (const [entryName, entry] of Object.entries(vulnerabilities)) {
    for (const via of viaOf(entry)) {
      if (!isBlockingAdvisory(via)) continue;

      const packageName = via.name || entryName;
      const ghsa = normalizeGhsa(via.url);
      const key = `${ghsa || `npm-${via.source}`}|${packageName}`;
      const reportHasDependents = (dependents.get(entryName) || new Set()).size > 0;
      const { topLevel, onPath } =
        lockGraph && !reportHasDependents && entry.isDirect !== true
          ? findTopLevelInLock(lockGraph, entryName)
          : findTopLevelPackages(vulnerabilities, dependents, entryName);
      const pathPackages = [...new Set([packageName, ...onPath])].sort();
      const directDependents = [
        ...(lock
          ? affectedDependentsInLock(lock, packageName, via.range)
          : dependents.get(entryName) || []),
      ].sort();
      const existing = advisories.get(key);

      if (existing) {
        existing.reaches = [...new Set([...existing.reaches, ...topLevel])].sort();
        existing.pathPackages = [...new Set([...existing.pathPackages, ...pathPackages])].sort();
        existing.dependents = [...new Set([...existing.dependents, ...directDependents])].sort();
        continue;
      }
      advisories.set(key, {
        ghsa,
        source: via.source,
        package: packageName,
        severity: via.severity,
        title: via.title || '',
        range: via.range || '',
        reaches: topLevel,
        pathPackages,
        dependents: directDependents,
      });
    }
  }

  return [...advisories.values()].sort(
    (a, b) => a.package.localeCompare(b.package) || String(a.ghsa).localeCompare(String(b.ghsa))
  );
}

// Names of the high or critical entries that no root advisory leads to. The gate
// only judges an entry through the dependents path that starts at a root
// advisory, because that path decides whether the advisory is dev-only. A high
// entry off every such path was never judged, so it has to fail the check;
// counting on npm to always write a complete report would let one slip through
// as a pass.
function findUntracedVulnerabilities(report) {
  const vulnerabilities = (report && report.vulnerabilities) || {};
  const dependents = buildDependents(vulnerabilities);
  const traced = new Set();
  const queue = [];

  for (const [name, entry] of Object.entries(vulnerabilities)) {
    if (viaOf(entry).some(isBlockingAdvisory)) {
      traced.add(name);
      queue.push(name);
    }
  }
  while (queue.length > 0) {
    for (const next of dependents.get(queue.shift()) || []) {
      if (!traced.has(next)) {
        traced.add(next);
        queue.push(next);
      }
    }
  }

  return Object.entries(vulnerabilities)
    .filter(
      ([name, entry]) => entry && BLOCKING_SEVERITIES.has(entry.severity) && !traced.has(name)
    )
    .map(([name]) => name)
    .sort();
}

// The newest affected version an advisory states, from a range such as
// "<=3.0.3". Any other shape (an exclusive bound, a wildcard) gives null, so only
// the plain case is compared against an exception.
function newestAffectedVersion(range) {
  const match = /<=\s*(\S+)\s*$/.exec(String(range || ''));
  return match && parseVersion(match[1]) ? match[1] : null;
}

function packageField(packageJson, field) {
  const value = packageJson && packageJson[field];
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

// Exceptions are for build tools. A name counts as dev-only when package.json
// lists it under devDependencies and nowhere the packaged app loads from. That
// is only the first half of the test: devDependencies also holds what vite
// bundles into the app, so findShippedPackages() answers the other half.
function isDevOnly(packageJson, name) {
  const lists = (field) => Object.hasOwn(packageField(packageJson, field), name);
  return lists('devDependencies') && !lists('dependencies') && !lists('optionalDependencies');
}

function readTextIfPresent(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

// The top-level `files` list of electron-builder.yml, as written. The nested
// per-platform `files` lists are indented, so they are not matched. Parsed by
// hand because the audit job has no YAML parser.
function readBuilderFiles(root) {
  const text = readTextIfPresent(path.join(root, BUILDER_CONFIG));
  const entries = [];
  let inFiles = false;

  for (const line of String(text || '').split(/\r?\n/)) {
    if (/^files:\s*$/.test(line)) {
      inFiles = true;
    } else if (inFiles) {
      const item = /^\s+-\s+(.+?)\s*$/.exec(line);
      if (item) entries.push(item[1].replace(/^(['"])(.*)\1$/, '$2'));
      else if (/^\S/.test(line)) break;
    }
  }
  return entries;
}

// The files and directories the packaged app's code comes from. dist-* is build
// output, which the sources it was built from already cover.
function sourceRoots(root) {
  const roots = new Set(APP_SOURCES);
  for (const entry of readBuilderFiles(root)) {
    if (entry.startsWith('!')) continue;
    const base = entry.replace(/(?:\/\*\*)?(?:\/\*)?$/, '');
    if (base === '' || /[*?{[]/.test(base) || /^dist/.test(base)) continue;
    roots.add(base);
  }
  return [...roots];
}

// Follows symbolic links, because what a link points at is packed like any other
// file, so a link cannot hide a file from the scan. `visited` holds the real path
// of every directory walked, so a link that loops back cannot keep it going.
function* walkSources(file, visited = new Set()) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch (error) {
    // Nothing there, or a link to something that is not (or to itself).
    if (error.code === 'ENOENT' || error.code === 'ELOOP') return;
    throw error;
  }
  if (stat.isFile()) {
    if (SOURCE_EXTENSIONS.has(path.extname(file))) yield file;
  } else if (stat.isDirectory() && !SKIPPED_DIRECTORIES.has(path.basename(file))) {
    const real = fs.realpathSync(file);
    if (visited.has(real)) return;
    visited.add(real);
    for (const name of fs.readdirSync(file).sort()) {
      yield* walkSources(path.join(file, name), visited);
    }
  }
}

// The text between the braces that follow `alias:`, or null.
function aliasBlock(text) {
  const start = /\balias\s*:\s*\{/.exec(text);
  if (!start) return null;

  let depth = 1;
  for (let i = start.index + start[0].length; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') depth -= 1;
    if (depth === 0) return text.slice(start.index + start[0].length, i);
  }
  return null;
}

// What the vite configs make an import specifier resolve to. A value that is a
// path (a resolve(...) call, or a string starting with . or /) is the app's own
// code, like '@hadw/renderer', and maps to null. A plain string names another
// package, like 'hls.js' -> 'hls.js/dist/hls.light.mjs', and an import of the
// key loads that package, even when the key is also a Node built-in, like
// 'events'.
function readViteAliases(root) {
  const aliases = new Map();
  // One `key: value` entry per line or after a comma, so the branches of a
  // ternary inside a resolve() call are not read as entries.
  const entry =
    /(?:^|,)\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_$][\w$]*))\s*:\s*(?:(['"])([^'"]*)\4)?/gm;

  for (const name of fs.readdirSync(root).sort()) {
    if (!VITE_CONFIG_PATTERN.test(name)) continue;
    const block = aliasBlock(fs.readFileSync(path.join(root, name), 'utf8'));
    for (const match of String(block || '').matchAll(entry)) {
      const key = match[1] || match[2] || match[3];
      const target = match[5];
      // If two configs disagree about a key, the package reading is the
      // cautious one.
      if (aliases.get(key)) continue;
      aliases.set(key, target && !/^[./]/.test(target) ? target : null);
    }
  }
  return aliases;
}

// The names of the workspace packages, such as @hadw/renderer. They are the
// app's own code, linked into node_modules, not something installed from npm.
function readWorkspaceNames(root, packageJson) {
  const workspaces = packageJson && packageJson.workspaces;
  const patterns = Array.isArray(workspaces)
    ? workspaces
    : (workspaces && workspaces.packages) || [];
  const names = new Set();

  for (const pattern of patterns) {
    if (typeof pattern !== 'string') continue;
    const base = path.join(root, pattern.replace(/\/\*$/, ''));
    const directories = pattern.endsWith('/*')
      ? (fs.existsSync(base) ? fs.readdirSync(base).sort() : []).map((name) =>
          path.join(base, name)
        )
      : [base];
    for (const directory of directories) {
      const text = readTextIfPresent(path.join(directory, 'package.json'));
      if (text === null) continue;
      const { name } = JSON.parse(text);
      if (typeof name === 'string') names.add(name);
    }
  }
  return names;
}

// The npm package an import specifier loads, or null when it loads the app's own
// code, a Node built-in, or something that is not a package name. Subpaths
// ('x/y', '@scope/x/y') reduce to the package, and so does a vite query or hash
// ('x?raw', 'x/y.css?inline'), which only says how to load the file.
function packageNameOf(specifier, aliases, workspaceNames) {
  let resolved = specifier;
  let aliased = false;
  for (const [key, target] of aliases) {
    if (specifier === key || specifier.startsWith(`${key}/`)) {
      if (target === null) return null;
      resolved = target + specifier.slice(key.length);
      aliased = true;
      break;
    }
  }

  // The alias lookup above compares the whole specifier, as vite's alias plugin
  // does, so the query and hash come off after it.
  resolved = resolved.replace(/[?#].*$/, '');

  // Relative and absolute paths, node:, data:, https: and the like.
  if (/^[./]/.test(resolved) || /^[a-z][a-z0-9+.-]*:/i.test(resolved)) return null;

  return packageNamed(resolved, workspaceNames, aliased);
}

// The package at the start of 'x', 'x/y', '@scope/x' or '@scope/x/y', or null when
// that is not an installable package's name. `isPackage` is for a caller that
// already knows it is one, such as an alias target or a path into node_modules,
// where a name that is also a Node built-in, like 'events', is still the package.
function packageNamed(nameOrSubpath, workspaceNames, isPackage) {
  const parts = nameOrSubpath.split('/');
  const name = nameOrSubpath.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  if (!PACKAGE_NAME_PATTERN.test(name) || workspaceNames.has(name)) return null;
  if (!isPackage && isBuiltin(name)) return null;
  return name;
}

const NODE_MODULES = 'node_modules/';

// Where Node finds `dependency` for the package installed at `location`: in that
// package's own node_modules, then in each node_modules around it up to the
// root's. Returns the lock file's location for it, or null when nothing installs it.
function resolveInstalled(packages, location, dependency) {
  let base = location;
  for (;;) {
    const candidate = `${base ? `${base}/` : ''}${NODE_MODULES}${dependency}`;
    if (packages[candidate]) return candidate;
    if (!base) return null;
    const enclosing = base.lastIndexOf(`/${NODE_MODULES}`);
    base = enclosing === -1 ? '' : base.slice(0, enclosing);
  }
}

// Whether `version` is inside an npm audit range such as "<8.0.0" or
// ">=7.5.5 <8.0.0" (alternatives joined by "||"). A range or version this cannot
// read counts as inside, so a check that uses it only grows stricter.
function rangeIncludes(range, version) {
  if (!parseVersion(version)) return true;
  const alternatives = String(range || '').split('||');
  return alternatives.some((alternative) => {
    const comparators = alternative.trim().split(/\s+/).filter(Boolean);
    if (comparators.length === 0) return true;
    return comparators.every((comparator) => {
      const match = /^(>=|<=|>|<|=)?\s*v?(\S+)$/.exec(comparator);
      if (!match || !parseVersion(match[2])) return true;
      const order = compareVersions(version, match[2]);
      switch (match[1]) {
        case '>=':
          return order >= 0;
        case '<=':
          return order <= 0;
        case '>':
          return order > 0;
        case '<':
          return order < 0;
        default:
          return order === 0;
      }
    });
  });
}

// The packages in the lock file that depend on `dependency` and would load an
// affected copy of it: the copy Node finds from where each one is installed, with
// a version inside `range`. A package that depends on the name but gets a fixed
// copy (node-gyp 13.2 with its own tar 8, beside app-builder-lib's tar 7) is not
// one, and does not have to be named in an exception's "blockedBy".
function affectedDependentsInLock(lock, dependency, range) {
  const packages = (lock && lock.packages) || {};
  const found = new Set();
  for (const [location, entry] of Object.entries(packages)) {
    if (!location || !entry || typeof entry !== 'object') continue;
    const listed = DEPENDENCY_FIELDS.some((field) => {
      const value = entry[field];
      return value && typeof value === 'object' && Object.hasOwn(value, dependency);
    });
    if (!listed) continue;
    const resolved = resolveInstalled(packages, location, dependency);
    if (!resolved) continue;
    if (!rangeIncludes(range, packages[resolved].version)) continue;
    const cut = location.lastIndexOf(NODE_MODULES);
    found.add(cut === -1 ? entry.name || location : location.slice(cut + NODE_MODULES.length));
  }
  return [...found];
}

// Adds to `shipped` every package the lock file installs for the ones already in
// it. A package that ships brings the packages it depends on, so a vulnerable
// package that one of them requires ships too. npm audit does not always say so:
// it only reports a dependent whose version range has no safe release to move to,
// and one whose range allows a fix, which could be that of a package between the
// shipped one and the advisory, is left out of the report and so out of the path
// that collectAdvisories() traces.
//
// A dependency is followed to the copy its dependent would load: the one in the
// dependent's own node_modules, else the nearest one above. Following the name
// alone would merge unrelated copies, so a shipped package using its nested js-yaml 4
// would drag in the build tools' js-yaml 3 and what that needs. The packages already
// in `shipped` are the starting points, and every copy of those counts, since
// nothing says which of them the app loads. Electron is not followed: its npm
// package downloads the runtime that every build packs, and is not itself packed. A
// missing lock file adds nothing; npm audit does not run without one, so the gate has
// already stopped by then.
function addInstalledDependencies(shipped, root) {
  const text = readTextIfPresent(path.join(root, LOCK_FILE));
  if (text === null) return;

  let lock;
  try {
    lock = JSON.parse(text);
  } catch (error) {
    throw new Error(`Could not read ${LOCK_FILE}: ${error.message}`, { cause: error });
  }
  const packages = packageField(lock, 'packages');
  if (Object.keys(packages).length === 0) {
    throw new Error(
      `${LOCK_FILE} has no "packages" list (lockfileVersion 1?), so the dependencies of the ` +
        'packages that ship could not be listed.'
    );
  }

  // A workspace is linked into node_modules, and the link stands for the workspace:
  // its dependencies are found from where it lives.
  const realLocation = (location) => {
    const entry = packages[location];
    return entry && entry.link && packages[entry.resolved] ? entry.resolved : location;
  };
  const entryAt = (location) => {
    const entry = packages[location];
    return entry && typeof entry === 'object' ? entry : null;
  };

  const queue = [];
  const seenLocations = new Set();
  const visit = (location, origin, why) => {
    const real = realLocation(location);
    if (seenLocations.has(real)) return;
    seenLocations.add(real);
    queue.push({ location: real, origin, why });
  };
  for (const location of Object.keys(packages)) {
    const at = location.lastIndexOf(NODE_MODULES);
    const name = at === -1 ? null : location.slice(at + NODE_MODULES.length);
    if (name !== null && name !== 'electron' && shipped.has(name)) {
      visit(location, name, shipped.get(name));
    }
  }

  while (queue.length > 0) {
    const { location, origin, why } = queue.shift();
    const entry = entryAt(location);
    if (!entry) continue;
    for (const field of DEPENDENCY_FIELDS) {
      for (const dependency of Object.keys(packageField(entry, field))) {
        if (dependency === 'electron') continue;
        const found = resolveInstalled(packages, location, dependency);
        const target = found && entryAt(realLocation(found));
        // An aliased dependency is installed under one name and audited under another, so
        // both count. A dependency nothing installs (an optional one for another platform)
        // still counts by its name.
        for (const known of [dependency, target && target.name]) {
          if (typeof known === 'string' && !shipped.has(known)) {
            shipped.set(known, `needed by ${origin}, which is ${why}`);
          }
        }
        if (found) visit(found, origin, why);
      }
    }
  }
}

// Every package the packaged app can load, each with the reason it counts, so
// the audit can tell a shipped package from a build tool. package.json alone
// cannot: Electron and the renderer's own bundled libraries (hls.js, sortablejs)
// sit under devDependencies, because electron-builder packs dependencies from
// node_modules while vite bundles whatever the renderer imports.
//
// So a package ships when it is Electron, is listed under dependencies or
// optionalDependencies, is imported by source the app loads, a script, a
// stylesheet or a page, or is installed for one of those. The scan is textual, so
// a commented-out import counts as one; being too cautious only stops an exception
// from being granted.
//
// It can also miss a package. It reads the names require, require.resolve and
// import() with the package written out in a string, and paths into node_modules.
// A loader bound to another name (const load = createRequire(__filename);
// load('x')) and a specifier computed at run time are not seen. The app uses
// neither today, and code that starts to needs a pattern of its own.
function findShippedPackages(root, packageJson) {
  const shipped = new Map([['electron', 'its runtime is in every package']]);
  for (const field of ['dependencies', 'optionalDependencies']) {
    for (const name of Object.keys(packageField(packageJson, field))) {
      if (!shipped.has(name)) shipped.set(name, `listed under ${field}`);
    }
  }

  const aliases = readViteAliases(root);
  const workspaceNames = readWorkspaceNames(root, packageJson);
  const seen = new Set();
  for (const sourceRoot of sourceRoots(root)) {
    for (const file of walkSources(path.join(root, sourceRoot))) {
      if (seen.has(file)) continue;
      seen.add(file);

      const relative = path.relative(root, file).split(path.sep).join('/');
      const text = fs.readFileSync(file, 'utf8');
      const add = (name) => {
        if (name && !shipped.has(name)) shipped.set(name, `imported by ${relative}`);
      };
      for (const pattern of SPECIFIER_PATTERNS) {
        for (const match of text.matchAll(pattern)) {
          add(packageNameOf(match[2], aliases, workspaceNames));
        }
      }
      for (const match of text.matchAll(NODE_MODULES_PATH)) {
        add(packageNamed(match[1], workspaceNames, true));
      }
    }
  }

  addInstalledDependencies(shipped, root);
  return shipped;
}

function describeAdvisory(advisory) {
  const id = advisory.ghsa || `npm advisory ${advisory.source}`;
  const range = advisory.range ? ` ${advisory.range}` : '';
  const title = advisory.title ? `: ${advisory.title}` : '';
  return `${id} (${advisory.package}${range}, ${advisory.severity})${title}`;
}

// Validates the exceptions file. Problems are returned, not thrown, so one run
// can report every mistake in the file at once.
function parseExceptions(data) {
  const errors = [];
  const entries = [];

  if (!data || typeof data !== 'object' || !Array.isArray(data.exceptions)) {
    return {
      entries,
      errors: [`${EXCEPTIONS_FILE} must be an object with an "exceptions" array.`],
    };
  }

  const seen = new Set();
  data.exceptions.forEach((raw, index) => {
    const where = `${EXCEPTIONS_FILE} entry ${index + 1}`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`${where} must be an object.`);
      return;
    }

    const before = errors.length;
    for (const field of Object.keys(raw)) {
      if (!EXCEPTION_FIELDS.includes(field)) errors.push(`${where} has unknown field "${field}".`);
    }

    const ghsa = typeof raw.ghsa === 'string' && /^GHSA(?:-[0-9a-z]{4}){3}$/.test(raw.ghsa);
    if (!ghsa) errors.push(`${where} needs a lowercase GHSA id such as GHSA-xxxx-xxxx-xxxx.`);
    if (typeof raw.package !== 'string' || !PACKAGE_NAME_PATTERN.test(raw.package)) {
      errors.push(`${where} needs the vulnerable npm package name in "package".`);
    }
    if (!parseVersion(raw.affectedUpTo)) {
      errors.push(`${where} needs "affectedUpTo" to be the newest affected version, e.g. 1.2.3.`);
    }
    if (
      !Array.isArray(raw.allowedVia) ||
      raw.allowedVia.length === 0 ||
      !raw.allowedVia.every((name) => typeof name === 'string' && PACKAGE_NAME_PATTERN.test(name))
    ) {
      errors.push(`${where} needs "allowedVia" to list the top-level packages it may reach.`);
    }
    if (typeof raw.reason !== 'string' || raw.reason.trim() === '') {
      errors.push(`${where} needs a "reason" explaining why the advisory is acceptable.`);
    }
    if (!isCalendarDate(raw.added)) errors.push(`${where} needs "added" as a YYYY-MM-DD date.`);
    if (!isCalendarDate(raw.expires)) {
      errors.push(`${where} needs "expires" as a YYYY-MM-DD date.`);
    } else if (isCalendarDate(raw.added) && raw.expires < raw.added) {
      errors.push(`${where} expires before it was added.`);
    }

    if (raw.blockedBy !== undefined) errors.push(...blockedByErrors(where, raw.blockedBy));

    const key = `${raw.ghsa}|${raw.package}`;
    if (seen.has(key)) errors.push(`${where} duplicates ${raw.ghsa} for ${raw.package}.`);
    seen.add(key);

    if (errors.length === before) entries.push(raw);
  });

  return { entries, errors };
}

// `blockedBy` is optional. It is for an advisory whose fix is only in a release
// that the packages depending on it do not accept yet: tar 8 fixes tar 7's
// advisories, but node-gyp and app-builder-lib ask for tar ^7.5.7 in their newest
// releases. Each entry names one of those packages and the caret range for the
// vulnerable package that its newest release declares under dependencies. The
// check reads that range from the registry, and the exception stops working as
// soon as one of them changes it or the fixed release falls inside it.
function blockedByErrors(where, value) {
  if (!Array.isArray(value) || value.length === 0) {
    return [`${where} has "blockedBy" that is not a non-empty list.`];
  }
  const errors = [];
  const names = new Set();
  value.forEach((blocker, index) => {
    const at = `${where} blockedBy ${index + 1}`;
    if (!blocker || typeof blocker !== 'object' || Array.isArray(blocker)) {
      errors.push(`${at} must be an object with "package" and "requires".`);
      return;
    }
    for (const field of Object.keys(blocker)) {
      if (!BLOCKER_FIELDS.includes(field)) errors.push(`${at} has unknown field "${field}".`);
    }
    if (typeof blocker.package !== 'string' || !PACKAGE_NAME_PATTERN.test(blocker.package)) {
      errors.push(`${at} needs the npm package name that holds the fix back in "package".`);
    } else if (names.has(blocker.package)) {
      errors.push(`${at} repeats ${blocker.package}.`);
    } else {
      names.add(blocker.package);
    }
    if (typeof blocker.requires !== 'string' || !CARET_RANGE_PATTERN.test(blocker.requires)) {
      errors.push(`${at} needs "requires" as a caret range such as ^7.5.7.`);
    }
  });
  return errors;
}

// Whether `version` is inside the caret range `range` (^X.Y.Z): the same major
// version, or for 0.x the same minor version, and not older. A prerelease is
// never inside, which is how npm reads a range without a prerelease in it.
function caretRangeAllows(range, version) {
  const match = CARET_RANGE_PATTERN.exec(range);
  const parsed = parseVersion(version);
  if (!match || !parsed || parsed.prerelease) return false;
  const base = match.slice(1, 4).map(Number);
  const [major, minor] = parsed.core;
  if (major !== base[0]) return false;
  if (base[0] === 0 && minor !== base[1]) return false;
  return compareVersions(version, base.join('.')) >= 0;
}

// The fix-available check for an exception with `blockedBy`: a newer release of
// the vulnerable package exists, so the exception holds only while every package
// in `blockedBy` still declares, in its newest release, a range that leaves that
// release out. Each blocker the registry cannot answer for is skipped with a
// warning, as the newest-version lookup is.
function checkBlockers(entry, latest, { getDeclaredRange, problems, warnings }) {
  for (const blocker of entry.blockedBy) {
    if (caretRangeAllows(blocker.requires, latest)) {
      problems.push(
        `${entry.package} ${latest} is inside ${blocker.requires}, the range the ${entry.ghsa} ` +
          `exception says ${blocker.package} asks for, so it can be used now. Update to it and ` +
          'delete the exception.'
      );
      continue;
    }
    if (typeof getDeclaredRange !== 'function') {
      problems.push(
        `The ${entry.ghsa} exception has "blockedBy", but the check was given no way to read ` +
          'what the blocking packages ask for.'
      );
      return;
    }
    let declared;
    try {
      declared = getDeclaredRange(blocker.package, entry.package);
    } catch (error) {
      warnings.push(
        `Could not read the ${entry.package} range of the newest ${blocker.package} release ` +
          `(${error.message}); skipped that part of the fix-available check for ${entry.ghsa}.`
      );
      continue;
    }
    if (declared !== blocker.requires) {
      const now = declared
        ? `now asks for ${entry.package} "${declared}"`
        : `no longer lists ${entry.package} under dependencies`;
      problems.push(
        `The newest ${blocker.package} release ${now}, not "${blocker.requires}" as the ` +
          `${entry.ghsa} exception says, so ${entry.package} ${latest} may be usable. Update ` +
          `${blocker.package} and ${entry.package}, then delete the exception or correct "blockedBy".`
      );
    }
  }
}

// The decision logic. `shippedPackages` is findShippedPackages()'s answer: a Map
// from each package the app ships to why. `getLatestVersion(packageName)` returns
// the newest published version and may throw when the registry cannot be reached;
// that only skips the fix-available check for that one entry. An answer that is
// not a version is a problem, not a skip: the registry was reached, and a check
// that quietly did nothing is how an available fix would go unnoticed.
function evaluate({
  advisories,
  untraced = [],
  packageJson,
  shippedPackages,
  exceptions,
  today,
  getLatestVersion,
  getDeclaredRange,
}) {
  if (!(shippedPackages instanceof Map)) {
    throw new Error('evaluate needs the packages that ship in the app, as a Map.');
  }

  const problems = [];
  const warnings = [];
  const excused = [];
  const matched = new Set();
  const shipping = new Set();

  if (untraced.length > 0) {
    problems.push(
      `The high or critical entries for ${untraced.join(', ')} do not lead back to any advisory ` +
        'in the npm audit report, so the report could not be fully traced and cannot be ' +
        'excused. Run npm audit and look at them by hand.'
    );
  }

  for (const entry of exceptions) {
    const notDevOnly = entry.allowedVia.filter((name) => !isDevOnly(packageJson, name));
    // Listing a package only under devDependencies does not make it a build tool:
    // Electron and the libraries vite bundles into the renderer are listed there.
    const shipped = entry.allowedVia.filter(
      (name) => !notDevOnly.includes(name) && shippedPackages.has(name)
    );
    if (notDevOnly.length === 0 && shipped.length === 0) continue;
    shipping.add(entry);
    if (notDevOnly.length > 0) {
      problems.push(
        `The exception for ${entry.ghsa} (${entry.package}) allows ${notDevOnly.join(', ')}, ` +
          'which package.json does not list only under devDependencies. An exception only ' +
          'covers tools that never ship in the app, so update the dependency instead.'
      );
    }
    if (shipped.length > 0) {
      const named = shipped.map((name) => `${name} (${shippedPackages.get(name)})`);
      const [verb, pronoun] = shipped.length === 1 ? ['ships', 'it'] : ['ship', 'them'];
      problems.push(
        `The exception for ${entry.ghsa} (${entry.package}) allows ${named.join(', ')}, ` +
          `which ${verb} in the app even though package.json lists ${pronoun} under ` +
          'devDependencies only. An exception only covers tools that never ship in the app, ' +
          'so update the dependency instead.'
      );
    }
  }

  for (const advisory of advisories) {
    const label = describeAdvisory(advisory);
    const entry = exceptions.find(
      (candidate) => candidate.ghsa === advisory.ghsa && candidate.package === advisory.package
    );

    if (!entry) {
      problems.push(
        `${label} is not excused. Update the dependency that pulls it in. If no patched ` +
          `release exists yet, add a narrow, dated entry to ${EXCEPTIONS_FILE}.`
      );
      continue;
    }
    matched.add(entry);

    let acceptable = !shipping.has(entry);
    const stated = newestAffectedVersion(advisory.range);
    if (stated && compareVersions(stated, entry.affectedUpTo) !== 0) {
      warnings.push(
        `npm audit now lists ${advisory.package} as affected up to ${stated}, but the ` +
          `${entry.ghsa} exception says "affectedUpTo" is ${entry.affectedUpTo}. Check the ` +
          'advisory and correct the entry.'
      );
    }
    if (advisory.reaches.length === 0) {
      acceptable = false;
      problems.push(
        `${label} could not be traced to a top-level package, so it cannot be excused.`
      );
    }
    const outside = advisory.reaches.filter((name) => !entry.allowedVia.includes(name));
    if (outside.length > 0) {
      acceptable = false;
      problems.push(
        `${label} now reaches ${outside.join(', ')}, which the exception does not allow ` +
          `(allowed: ${entry.allowedVia.join(', ')}). Check whether that path ships in the app ` +
          'and update the dependency instead of widening the exception.'
      );
    }
    // allowedVia only names where the path ends. The advisory also ships when its
    // own package, or any package between it and the allowed ones, is loaded by the
    // app: application code can import braces while stylelint, the dev-only tool the
    // exception allows, is only one more package that depends on it. The allowed
    // packages themselves are judged above.
    const shippedOnPath = advisory.pathPackages.filter(
      (name) => shippedPackages.has(name) && !entry.allowedVia.includes(name)
    );
    if (shippedOnPath.length > 0) {
      acceptable = false;
      const named = shippedOnPath.map((name) => `${name} (${shippedPackages.get(name)})`);
      const [verb, copula] = shippedOnPath.length === 1 ? ['ships', 'is'] : ['ship', 'are'];
      problems.push(
        `${label} cannot be excused because ${named.join(', ')} ${verb} in the app and ${copula} on ` +
          `the path from the advisory to ${advisory.reaches.join(', ')}. An exception only ` +
          'covers an advisory whose whole path stays out of the app, so update the dependency ' +
          'instead.'
      );
    }
    if (entry.blockedBy) {
      const named = entry.blockedBy.map((blocker) => blocker.package);
      const unnamed = advisory.dependents.filter((name) => !named.includes(name));
      const strangers = named.filter((name) => !advisory.dependents.includes(name));
      if (unnamed.length > 0) {
        acceptable = false;
        problems.push(
          `${label} is also required by ${unnamed.join(', ')}, which "blockedBy" does not ` +
            'name. Check whether its newest release accepts a fixed version, and update it if so.'
        );
      }
      if (strangers.length > 0) {
        acceptable = false;
        problems.push(
          `The exception for ${entry.ghsa} (${entry.package}) names ${strangers.join(', ')} in ` +
            `"blockedBy", but package-lock.json has no such package depending on ${entry.package}. ` +
            'Correct the entry.'
        );
      }
    }
    if (today > entry.expires) {
      acceptable = false;
      problems.push(
        `The exception for ${entry.ghsa} (${entry.package}) expired on ${entry.expires}. ` +
          'Check whether a patched release exists and update to it. If none does, renew the ' +
          'entry with a short new expiry.'
      );
    }
    if (acceptable) excused.push({ advisory, entry });
  }

  for (const entry of exceptions) {
    if (!matched.has(entry)) {
      problems.push(
        `The exception for ${entry.ghsa} (${entry.package}) matches no current high or critical ` +
          `advisory. Delete it from ${EXCEPTIONS_FILE}.`
      );
      continue;
    }

    let latest;
    try {
      latest = getLatestVersion(entry.package);
    } catch (error) {
      warnings.push(
        `Could not check for a newer ${entry.package} release (${error.message}); skipped the ` +
          `fix-available check for ${entry.ghsa}.`
      );
      continue;
    }

    if (!parseVersion(latest)) {
      problems.push(
        `The registry answered "${latest}" for the newest ${entry.package} release, which is not ` +
          `a version, so the fix-available check for ${entry.ghsa} could not run. Run it again, ` +
          'and check by hand whether a patched release exists if it keeps happening.'
      );
    } else if (compareVersions(latest, entry.affectedUpTo) > 0) {
      if (entry.blockedBy) {
        checkBlockers(entry, latest, { getDeclaredRange, problems, warnings });
        continue;
      }
      problems.push(
        `${entry.package} ${latest} is published and newer than ${entry.affectedUpTo}, the ` +
          `last version the ${entry.ghsa} exception covers, so a fix may exist. Update to it ` +
          `and delete the exception. If ${latest} is still affected, review the advisory ` +
          'before raising "affectedUpTo".'
      );
    }
  }

  return { ok: problems.length === 0, problems, warnings, excused };
}

function formatResult(result, advisoryCount) {
  const stdout = [`npm audit reported ${advisoryCount} high or critical advisories.`];
  const stderr = [];

  if (result.excused.length > 0) {
    stdout.push(`Excused by ${EXCEPTIONS_FILE}:`);
    for (const { advisory, entry } of result.excused) {
      stdout.push(
        `- ${entry.ghsa} ${entry.package} ${advisory.range || `<=${entry.affectedUpTo}`} via ` +
          `${advisory.reaches.join(', ')}, excused until ${entry.expires}`,
        `  ${entry.reason}`
      );
      if (entry.blockedBy) {
        const held = entry.blockedBy.map((blocker) => `${blocker.package} ${blocker.requires}`);
        stdout.push(`  Held back by: ${held.join(', ')}`);
      }
    }
  }
  for (const warning of result.warnings) stderr.push(`Warning: ${warning}`);

  if (result.ok) {
    stdout.push('Dependency audit passed.');
  } else {
    for (const problem of result.problems) stderr.push(`Error: ${problem}`);
    stderr.push(`Dependency audit failed with ${result.problems.length} problem(s).`);
  }

  return { stdout, stderr };
}

// Everything except process and network access, so tests can run it directly.
function check({
  report,
  exceptionsData,
  packageJson,
  shippedPackages,
  today,
  getLatestVersion,
  getDeclaredRange,
  lock = null,
}) {
  const { entries, errors } = parseExceptions(exceptionsData);
  if (errors.length > 0) {
    return {
      ok: false,
      stdout: [],
      stderr: [...errors.map((message) => `Error: ${message}`), 'Dependency audit failed.'],
    };
  }

  const advisories = collectAdvisories(report, lock);
  const result = evaluate({
    advisories,
    untraced: findUntracedVulnerabilities(report),
    packageJson,
    shippedPackages,
    exceptions: entries,
    today,
    getLatestVersion,
    getDeclaredRange,
  });
  return { ok: result.ok, ...formatResult(result, advisories.length) };
}

function parseAuditReport(stdout) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error('npm audit did not return JSON, so the tree could not be checked.');
  }
  if (report && report.error) {
    // A failed request puts the useful text in the top-level message and leaves
    // error.summary empty, so look in all of them.
    const { code, summary, detail } = report.error;
    const reason = report.message || summary || detail || code || 'no details';
    throw new Error(`npm audit failed: ${reason}`);
  }
  if (!report || typeof report.vulnerabilities !== 'object' || report.vulnerabilities === null) {
    throw new Error('npm audit returned an unexpected report, so the tree could not be checked.');
  }
  return report;
}

function runNpm(args) {
  return spawnSync('npm', args, {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: NPM_TIMEOUT_MS,
    // npm is npm.cmd on Windows. The arguments are fixed strings and package
    // names that parseExceptions has already restricted to npm's name syntax.
    shell: process.platform === 'win32',
  });
}

function readAuditReport() {
  // npm audit covers devDependencies unless told otherwise, and no flag here
  // changes that: Electron is a devDependency, but its runtime ships in every
  // package.
  const result = runNpm(['audit', '--json']);
  if (result.error) throw new Error(`Could not run npm audit: ${result.error.message}`);
  // npm audit exits 1 when it finds anything, so the JSON is what matters.
  return parseAuditReport(result.stdout);
}

function fetchLatestVersion(packageName) {
  const result = runNpm(['view', packageName, 'version']);
  if (result.error) throw new Error(result.error.message);
  const version = String(result.stdout || '').trim();
  if (result.status !== 0 || !version) {
    const detail = String(result.stderr || '')
      .trim()
      .split('\n')[0];
    throw new Error(detail || `npm view exited with ${result.status}`);
  }
  return version;
}

// The range the newest release of `packageName` declares for `dependency` under
// dependencies, or '' when it does not list it there.
function fetchDeclaredRange(packageName, dependency) {
  const result = runNpm(['view', packageName, `dependencies.${dependency}`]);
  if (result.error) throw new Error(result.error.message);
  if (result.status !== 0) {
    const detail = String(result.stderr || '')
      .trim()
      .split('\n')[0];
    throw new Error(detail || `npm view exited with ${result.status}`);
  }
  return String(result.stdout || '').trim();
}

// Several exceptions can name the same package, as one per tar advisory does, so
// each registry question is asked once per run. A failure is remembered too.
function remembered(lookup) {
  const answers = new Map();
  return (...args) => {
    const key = args.join('\0');
    if (!answers.has(key)) {
      try {
        answers.set(key, { value: lookup(...args) });
      } catch (error) {
        answers.set(key, { error });
      }
    }
    const answer = answers.get(key);
    if (answer.error) throw answer.error;
    return answer.value;
  };
}

function main() {
  try {
    const exceptionsData = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, EXCEPTIONS_FILE), 'utf8')
    );
    const packageJson = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    const { stdout, stderr, ok } = check({
      report: readAuditReport(),
      exceptionsData,
      packageJson,
      shippedPackages: findShippedPackages(REPO_ROOT, packageJson),
      lock: JSON.parse(fs.readFileSync(path.join(REPO_ROOT, LOCK_FILE), 'utf8')),
      today: new Date().toISOString().slice(0, 10),
      getLatestVersion: remembered(fetchLatestVersion),
      getDeclaredRange: remembered(fetchDeclaredRange),
    });
    stdout.forEach((line) => console.log(line));
    stderr.forEach((line) => console.error(line));
    process.exitCode = ok ? 0 : 1;
  } catch (error) {
    console.error(`Error: ${error.message}`);
    console.error('Dependency audit failed.');
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  EXCEPTIONS_FILE,
  caretRangeAllows,
  check,
  collectAdvisories,
  compareVersions,
  evaluate,
  findShippedPackages,
  findTopLevelPackages,
  findUntracedVulnerabilities,
  readBuilderFiles,
  parseAuditReport,
  parseExceptions,
};
