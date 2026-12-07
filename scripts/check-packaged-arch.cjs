#!/usr/bin/env node
'use strict';

/**
 * Checks that a packaged Linux app is built for one processor throughout.
 *
 *   node scripts/check-packaged-arch.cjs <unpacked app folder> <x64|arm64>
 *
 * <unpacked app folder> is what electron-builder packs into every Linux package of that processor:
 * dist/linux-unpacked for x64 and dist/linux-arm64-unpacked for arm64. The check fails when a
 * program or library in it is built for another processor, when the layer-shell helper is missing
 * (electron-builder packs without complaint when the helper was never built), and when the build
 * of uiohook-napi the app would load there is not one for that processor.
 *
 * That last one is why this exists. uiohook-napi comes with ready-made builds, and the one it
 * labels linux-arm64 is in fact built for x86-64, so an arm64 package only has a keyboard hook
 * that loads when the build machine compiled one (electron-builder's rebuild step, which leaves
 * build/Release/uiohook_napi.node). The app does not load the hook on Linux today, so a package
 * without one starts and passes its smoke test; this is where it would be noticed.
 *
 * On a computer with the package's own processor, the hook is also loaded and the layer-shell
 * helper started (`--version`), to see that they do. The hook looks for an X display as it loads,
 * so run the check under xvfb-run where there is none.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// e_machine in an ELF header, for each processor a package is built for.
const ELF_MACHINES = { x64: 62, arm64: 183 };
const MACHINE_NAMES = { 3: 'x86', 40: 'arm', 62: 'x86-64', 183: 'arm64', 258: 'loongarch' };
const ELF_MAGIC = Buffer.from('\x7fELF', 'latin1');

// Paths inside the app, written with forward slashes whatever system this runs on.
const EXECUTABLE = 'home-assistant-widget';
const HELPER = 'resources/helpers/windowtolayer';
const UIOHOOK = 'resources/app.asar.unpacked/node_modules/uiohook-napi';
// The ready-made builds for other systems' processors, which ship as they come.
const READY_MADE = `${UIOHOOK}/prebuilds/`;

/** The processor an ELF file is built for, as its e_machine number, or null for any other file. */
function elfMachine(file, fsModule = fs) {
  const head = Buffer.alloc(20);
  const descriptor = fsModule.openSync(file, 'r');
  try {
    if (fsModule.readSync(descriptor, head, 0, head.length, 0) < head.length) return null;
  } finally {
    fsModule.closeSync(descriptor);
  }
  if (!head.subarray(0, 4).equals(ELF_MAGIC)) return null;
  // Byte 5 says which way round the numbers are; every processor here is little-endian.
  return head[5] === 2 ? head.readUInt16BE(18) : head.readUInt16LE(18);
}

function machineName(machine) {
  return MACHINE_NAMES[machine] || `processor type ${machine}`;
}

function* filesUnder(folder) {
  for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* filesUnder(full);
    else if (entry.isFile()) yield full;
  }
}

/**
 * The build of a native module that its loader, node-gyp-build, takes on Linux on `arch`: the one
 * compiled on the build machine if there is one, else the ready-made one for that processor. It is
 * asked in a process of its own, because it reads the processor once, when it is first loaded.
 */
function resolveNativeBuild(moduleFolder, arch) {
  return execFileSync(
    process.execPath,
    [
      '-e',
      "process.stdout.write(require('node-gyp-build').resolve(process.argv[1]))",
      moduleFolder,
    ],
    {
      cwd: path.resolve(__dirname, '..'),
      encoding: 'utf8',
      env: { ...process.env, npm_config_platform: 'linux', npm_config_arch: arch },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
}

/** Starts the layer-shell helper far enough to print its version; throws if it does not start. */
function runLayerShellHelper(file) {
  execFileSync(file, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Loads a native module in a process of its own; throws with the loader's message if it cannot. */
function loadNativeBuild(file) {
  execFileSync(process.execPath, ['-e', 'require(process.argv[1])', file], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Every problem with the packaged app in `appFolder` as a build for `arch`; empty when it is sound.
 * @param {string} appFolder
 * @param {string} arch - 'x64' or 'arm64'.
 * @param {object} [options]
 * @param {Function} [options.resolveBuild] - (moduleFolder, arch) => the .node file the app loads.
 * @param {?Function} [options.loadBuild] - (file) => throws when it does not load. Null skips the
 *   load, as does a computer with another processor or system than the package's.
 * @param {?Function} [options.runHelper] - (file) => throws when the layer-shell helper does not
 *   start. Skipped the same way.
 * @param {string} [options.hostArch]
 * @param {string} [options.hostPlatform]
 * @param {string} [options.display] - The X display, which the hook needs in order to load.
 */
function checkPackagedArch(
  appFolder,
  arch,
  {
    resolveBuild = resolveNativeBuild,
    loadBuild = loadNativeBuild,
    runHelper = runLayerShellHelper,
    hostArch = process.arch,
    hostPlatform = process.platform,
    display = process.env.DISPLAY,
  } = {}
) {
  const wanted = ELF_MACHINES[arch];
  if (!wanted) throw new Error(`No Linux package is built for ${arch}: only x64 and arm64.`);
  const problems = [];
  const relative = (file) => path.relative(appFolder, file).split(path.sep).join('/');

  for (const file of filesUnder(appFolder)) {
    if (relative(file).startsWith(READY_MADE)) continue;
    const machine = elfMachine(file);
    if (machine !== null && machine !== wanted) {
      problems.push(`${relative(file)} is built for ${machineName(machine)}, not ${arch}.`);
    }
  }

  for (const needed of [EXECUTABLE, HELPER]) {
    const file = path.join(appFolder, needed);
    if (!fs.existsSync(file)) problems.push(`${needed} is missing.`);
    else if (elfMachine(file) === null) problems.push(`${needed} is not a program.`);
  }
  // Nothing else starts the helper before a release: the smoke launches run without a Wayland
  // compositor, where the app never calls it.
  const canRun = hostPlatform === 'linux' && hostArch === arch;
  const helper = path.join(appFolder, HELPER);
  if (runHelper && canRun && elfMachine(helper) === wanted) {
    try {
      runHelper(helper);
    } catch (error) {
      problems.push(`${HELPER} does not start: ${firstLine(error)}`);
    }
  }

  const uiohook = path.join(appFolder, UIOHOOK);
  if (!fs.existsSync(uiohook)) {
    problems.push(`${UIOHOOK} is missing.`);
    return problems;
  }
  let build;
  try {
    build = resolveBuild(uiohook, arch);
  } catch (error) {
    problems.push(`uiohook-napi has no build to load on ${arch}: ${firstLine(error)}`);
    return problems;
  }
  const machine = elfMachine(build);
  if (machine !== wanted) {
    const found = machine === null ? 'not a native module' : `built for ${machineName(machine)}`;
    problems.push(
      `The uiohook-napi build the app loads on ${arch}, ${relative(build)}, is ${found}. ` +
        'The package needs one compiled for it: build it on a computer with that processor, ' +
        'with the rebuild step on.'
    );
    return problems;
  }
  if (loadBuild && canRun) {
    if (!display) {
      problems.push(
        `${relative(build)} was not loaded, because it needs an X display to load: run this check under xvfb-run.`
      );
      return problems;
    }
    try {
      loadBuild(build);
    } catch (error) {
      problems.push(`${relative(build)} does not load: ${firstLine(error)}`);
    }
  }
  return problems;
}

/** The line of a failed command's output that says what went wrong. */
function firstLine(error) {
  const text = `${error.stderr || ''}`.trim() || error.message;
  const lines = text.split('\n').map((line) => line.trim());
  return (
    // Node prints the source line that threw before the error itself, and that line can say
    // "Error" too: the error's own line starts with its name.
    lines.find((line) => /^\w*Error: /.test(line)) ||
    lines.find((line) => /error|cannot/i.test(line)) ||
    lines[0]
  );
}

if (require.main === module) {
  const [appFolder, arch] = process.argv.slice(2);
  if (!appFolder || !arch) {
    console.error('Usage: node scripts/check-packaged-arch.cjs <unpacked app folder> <x64|arm64>');
    process.exit(2);
  }
  try {
    const problems = checkPackagedArch(appFolder, arch);
    if (problems.length > 0) {
      console.error(`${appFolder} is not a sound ${arch} build:`);
      for (const problem of problems) console.error(`  - ${problem}`);
      process.exit(1);
    }
    const loaded =
      process.platform === 'linux' && process.arch === arch
        ? 'its keyboard hook loads and its layer-shell helper starts'
        : 'its keyboard hook is one for that processor (not loaded: this computer is another kind)';
    console.log(`${appFolder} is built for ${arch} throughout, and ${loaded}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { checkPackagedArch, elfMachine, resolveNativeBuild };
