#!/usr/bin/env node
'use strict';

/**
 * Checks that a packaged Linux or Windows app is built for one processor throughout.
 *
 *   node scripts/check-packaged-arch.cjs <unpacked app folder> <x64|arm64> [linux|win32]
 *
 * <unpacked app folder> is what electron-builder packs into every package of that processor:
 * dist/linux-unpacked and dist/win-unpacked for x64, dist/linux-arm64-unpacked and
 * dist/win-arm64-unpacked for arm64. The system the package is for is the one this runs on unless
 * it is named. The check fails when a program or library in the folder is built for another
 * processor or another system, when the app's own program is missing, on Linux when the layer-shell
 * helper is missing (electron-builder packs without complaint when the helper was never built), and
 * when the build of uiohook-napi the app would load there is not one for that processor.
 *
 * That last one is why this exists. uiohook-napi comes with ready-made builds, and its loader takes
 * one compiled on the build machine (electron-builder's rebuild step, which leaves
 * build/Release/uiohook_napi.node) before them. On Linux the ready-made build it labels linux-arm64
 * is in fact built for x86-64, so an arm64 package only has a keyboard hook that loads when the
 * build machine compiled one. On Windows the ready-made builds are what they say, and the hazard is
 * the other way round: a hook compiled for the build machine's processor, or left over from another
 * build, is taken first. The app starts without a hook, on Linux because it does not load it and on
 * Windows because it only logs that the popup hotkey is off, so a package without one passes its
 * smoke test; this is where it would be noticed.
 *
 * On a computer with the package's own system and processor, the hook is also loaded, and on Linux
 * the layer-shell helper started (`--version`), to see that they do. On Linux the hook looks for
 * an X display as it loads, so run the check under xvfb-run where there is none.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ELF_MAGIC = Buffer.from('\x7fELF', 'latin1');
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

/**
 * The processor a Windows program or library (a PE file: .exe, .dll, .node) is built for, as the
 * Machine number of its header, or null for any other file.
 */
function peMachine(file, fsModule = fs) {
  const descriptor = fsModule.openSync(file, 'r');
  try {
    const head = Buffer.alloc(64);
    if (fsModule.readSync(descriptor, head, 0, head.length, 0) < head.length) return null;
    if (head.toString('latin1', 0, 2) !== 'MZ') return null;
    // The old DOS header ends with where the real one starts: "PE\0\0", then the processor.
    const signature = Buffer.alloc(6);
    const at = head.readUInt32LE(0x3c);
    if (fsModule.readSync(descriptor, signature, 0, signature.length, at) < signature.length) {
      return null;
    }
    if (signature.toString('latin1', 0, 4) !== 'PE\0\0') return null;
    return signature.readUInt16LE(4);
  } finally {
    fsModule.closeSync(descriptor);
  }
}

// What a package for each system is made of. Paths are inside the app, written with forward
// slashes whatever system this runs on; `machines` are the numbers its programs carry for each
// processor a package is built for.
const PLATFORMS = {
  linux: {
    name: 'Linux',
    machineOf: elfMachine,
    machines: { x64: 62, arm64: 183 },
    machineNames: { 3: 'x86', 40: 'arm', 62: 'x86-64', 183: 'arm64', 258: 'loongarch' },
    // The app's own program, and the layer-shell helper.
    needed: ['home-assistant-widget', 'resources/helpers/windowtolayer'],
    helper: 'resources/helpers/windowtolayer',
    notNative: 'not a native module',
    // The hook looks for an X display as it loads.
    loadNeedsDisplay: true,
  },
  win32: {
    name: 'Windows',
    machineOf: peMachine,
    machines: { x64: 0x8664, arm64: 0xaa64 },
    machineNames: { 0x14c: '32-bit x86', 0x1c4: '32-bit ARM', 0x8664: 'x64', 0xaa64: 'arm64' },
    needed: ['HA Desktop Widget.exe'],
    // Programs that may be another processor's. electron-builder puts NSIS's elevate.exe in
    // every package it makes an installer from, for an update that needs administrator rights,
    // and it is a 32-bit x86 program whatever the package is built for: x64 Windows and Windows
    // on Arm both run one.
    builtFor: { 'resources/elevate.exe': 0x14c },
    notNative: 'not a Windows native module',
    loadNeedsDisplay: false,
  },
};

function machineName(platform, machine) {
  return platform.machineNames[machine] || `processor type ${machine}`;
}

// In name order, so the findings come out the same on every system: Windows and Linux list a
// folder in different orders.
function* filesUnder(folder) {
  const entries = fs
    .readdirSync(folder, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entry of entries) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory()) yield* filesUnder(full);
    else if (entry.isFile()) yield full;
  }
}

/**
 * The build of a native module that its loader, node-gyp-build, takes on `platform` on `arch`: the
 * one compiled on the build machine if there is one, else the ready-made one for that system and
 * processor. It is asked in a process of its own, because it reads both once, when it is first
 * loaded.
 */
function resolveNativeBuild(moduleFolder, arch, platform = 'linux') {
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
      env: { ...process.env, npm_config_platform: platform, npm_config_arch: arch },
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
 * @param {string} [options.platform] - The system the package is for, 'linux' or 'win32'. The one
 *   this runs on unless it is named.
 * @param {Function} [options.resolveBuild] - (moduleFolder, arch, platform) => the .node file the
 *   app loads.
 * @param {?Function} [options.loadBuild] - (file) => throws when it does not load. Null skips the
 *   load, as does a computer with another processor or system than the package's.
 * @param {?Function} [options.runHelper] - (file) => throws when the layer-shell helper does not
 *   start. Skipped the same way.
 * @param {string} [options.hostArch]
 * @param {string} [options.hostPlatform]
 * @param {string} [options.display] - The X display, which the hook needs in order to load on
 *   Linux.
 */
function checkPackagedArch(
  appFolder,
  arch,
  {
    hostArch = process.arch,
    hostPlatform = process.platform,
    platform = hostPlatform,
    resolveBuild = resolveNativeBuild,
    loadBuild = loadNativeBuild,
    runHelper = runLayerShellHelper,
    display = process.env.DISPLAY,
  } = {}
) {
  const system = PLATFORMS[platform];
  if (!system) {
    throw new Error(
      `No check is known for ${platform} packages: only ${Object.keys(PLATFORMS).join(' and ')}.`
    );
  }
  const wanted = system.machines[arch];
  if (!wanted) {
    throw new Error(
      `No ${system.name} package is built for ${arch}: only ${Object.keys(system.machines).join(' and ')}.`
    );
  }
  const others = Object.values(PLATFORMS).filter((other) => other !== system);
  const problems = [];
  const relative = (file) => path.relative(appFolder, file).split(path.sep).join('/');

  for (const file of filesUnder(appFolder)) {
    if (relative(file).startsWith(READY_MADE)) continue;
    const machine = system.machineOf(file);
    if (machine !== null) {
      const also = system.builtFor?.[relative(file)];
      if (machine !== wanted && machine !== also) {
        problems.push(
          `${relative(file)} is built for ${machineName(system, machine)}, not ${arch}.`
        );
      }
      continue;
    }
    const foreign = others.find((other) => other.machineOf(file) !== null);
    if (foreign) {
      problems.push(`${relative(file)} is built for ${foreign.name}, not ${system.name}.`);
    }
  }

  for (const needed of system.needed) {
    const file = path.join(appFolder, needed);
    if (!fs.existsSync(file)) problems.push(`${needed} is missing.`);
    else if (system.machineOf(file) === null) problems.push(`${needed} is not a program.`);
  }
  // What can be started here: a package for this system and this processor.
  const canRun = hostPlatform === platform && hostArch === arch;
  // Nothing else starts the layer-shell helper before a release: the smoke launches run without a
  // Wayland compositor, where the app never calls it.
  if (runHelper && canRun && system.helper) {
    const helper = path.join(appFolder, system.helper);
    if (system.machineOf(helper) === wanted) {
      try {
        runHelper(helper);
      } catch (error) {
        problems.push(`${system.helper} does not start: ${firstLine(error)}`);
      }
    }
  }

  const uiohook = path.join(appFolder, UIOHOOK);
  if (!fs.existsSync(uiohook)) {
    problems.push(`${UIOHOOK} is missing.`);
    return problems;
  }
  let build;
  try {
    build = resolveBuild(uiohook, arch, platform);
  } catch (error) {
    problems.push(`uiohook-napi has no build to load on ${arch}: ${firstLine(error)}`);
    return problems;
  }
  const machine = system.machineOf(build);
  if (machine !== wanted) {
    const found = machine === null ? system.notNative : `built for ${machineName(system, machine)}`;
    problems.push(
      `The uiohook-napi build the app loads on ${arch}, ${relative(build)}, is ${found}. ` +
        'The package needs one compiled for it: build it on a computer with that processor, ' +
        'with the rebuild step on.'
    );
    return problems;
  }
  if (loadBuild && canRun) {
    if (system.loadNeedsDisplay && !display) {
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
  const [appFolder, arch, platform = process.platform, ...rest] = process.argv.slice(2);
  if (!appFolder || !arch || rest.length > 0) {
    console.error(
      'Usage: node scripts/check-packaged-arch.cjs <unpacked app folder> <x64|arm64> [linux|win32]'
    );
    process.exit(2);
  }
  try {
    const problems = checkPackagedArch(appFolder, arch, { platform });
    if (problems.length > 0) {
      console.error(`${appFolder} is not a sound ${arch} build:`);
      for (const problem of problems) console.error(`  - ${problem}`);
      process.exit(1);
    }
    const loaded =
      process.platform !== platform || process.arch !== arch
        ? 'its keyboard hook is one for that processor (not loaded: this computer is another kind)'
        : platform === 'linux'
          ? 'its keyboard hook loads and its layer-shell helper starts'
          : 'its keyboard hook loads';
    console.log(`${appFolder} is built for ${arch} throughout, and ${loaded}.`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  checkPackagedArch,
  elfMachine,
  peMachine,
  resolveNativeBuild,
  WINDOWS_MACHINES: PLATFORMS.win32.machines,
};
