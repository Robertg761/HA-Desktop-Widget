#!/usr/bin/env node
'use strict';

/**
 * Smoke-launches every file of a release build that people download and run, on the system the
 * build job runs on.
 *
 *   node scripts/smoke-launch-release.cjs <dist dir> <version>
 *
 * The Linux and the Windows files come in a set for each processor, 64-bit Intel and AMD (x64) and
 * 64-bit ARM (arm64), and each set is launched by the build job for it, on a runner with that
 * processor: only the files of that set are looked for. On Linux the other set would not start. On
 * Windows on Arm the x64 files would, under emulation, which is why the installed app is also read
 * to see that it is the build for the runner's processor.
 *
 * Windows: the Setup.exe is installed silently and the installed app launched, then, on x64, the
 * portable .exe is launched (there is no portable build for arm64). macOS: the app is launched from the mounted .dmg and from the update .zip.
 * Linux: the AppImage is launched, the .deb installed with apt and launched, the .rpm installed
 * with dnf and launched on Fedora in a container, and on a stable release the Arch tarball unpacked
 * and launched. Each launch is the app's own --smoke-test, which opens it on a throwaway profile
 * and quits once the window and tray are up. It passes only when the app exits 0 and wrote
 * HA_WIDGET_SMOKE_TEST_OK to the result file it is given, so a launcher that hides the app's exit
 * code or output (the portable build's self-extractor) cannot pass by accident.
 *
 * Linux needs xvfb-run, dbus-run-session and Docker; the release workflow installs the first two
 * (hosted runners have Docker) and lifts Ubuntu's AppArmor block on unprivileged user namespaces,
 * so the AppImage and the tarball start with Chromium's sandbox on, as they do on Fedora or Arch.
 * The AppImage must start without libfuse2, which current Ubuntu no longer installs: the workflow
 * does not install it, and the AppImage is refused before it is launched if its runtime still asks
 * for that library, so a runner that happens to have it cannot hide the difference.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  SMOKE_TEST_PROFILE_PREFIX,
  SMOKE_TEST_RESULT_ENV,
} = require('../src/smoke-test-profile.cjs');
const { peMachine, WINDOWS_MACHINES } = require('./check-packaged-arch.cjs');

const APP_NAME = 'HA Desktop Widget';
const LINUX_EXECUTABLE = 'home-assistant-widget';
const SMOKE_OK = 'HA_WIDGET_SMOKE_TEST_OK';
const LAUNCH_TIMEOUT_MS = 120000;

// `arch` is the processor a file is built for, as Node names it. A format without one is a single
// file for every processor (the macOS builds are universal).
const FORMATS = {
  win32: [
    {
      kind: 'nsis-setup',
      label: 'Windows installer',
      pattern: /-win-x64-Setup\.exe$/,
      arch: 'x64',
    },
    {
      kind: 'portable',
      label: 'Windows portable',
      pattern: /-win-x64-Portable\.exe$/,
      arch: 'x64',
    },
    {
      kind: 'nsis-setup',
      label: 'Windows installer',
      pattern: /-win-arm64-Setup\.exe$/,
      arch: 'arm64',
    },
  ],
  darwin: [
    { kind: 'dmg', label: 'macOS disk image', pattern: /-universal\.dmg$/ },
    { kind: 'mac-zip', label: 'macOS update zip', pattern: /-universal-mac\.zip$/ },
  ],
  // Each Linux package format has its own name for the processor in the file name.
  linux: [
    { kind: 'appimage', label: 'AppImage', pattern: /-linux-x86_64\.AppImage$/, arch: 'x64' },
    { kind: 'deb', label: 'Debian package', pattern: /-linux-amd64\.deb$/, arch: 'x64' },
    { kind: 'rpm', label: 'RPM package', pattern: /-linux-x86_64\.rpm$/, arch: 'x64' },
    {
      kind: 'arch-tarball',
      label: 'Arch tarball',
      pattern: /-linux-x64\.tar\.gz$/,
      arch: 'x64',
      stableOnly: true,
    },
    { kind: 'appimage', label: 'AppImage', pattern: /-linux-arm64\.AppImage$/, arch: 'arm64' },
    { kind: 'deb', label: 'Debian package', pattern: /-linux-arm64\.deb$/, arch: 'arm64' },
    { kind: 'rpm', label: 'RPM package', pattern: /-linux-aarch64\.rpm$/, arch: 'arm64' },
  ],
};

/**
 * Which files to launch: one per downloadable format of `platform` that is built for this
 * processor, found by name in `names`.
 * @param {string} platform - process.platform of the system the launches run on.
 * @param {string[]} names - The file names in the build's output folder.
 * @param {string} version
 * @param {string} [windowsKind] - The single download produced by a Windows matrix job.
 * @param {string} [arch] - process.arch of that system.
 */
function planLaunches(platform, names, version, arch = process.arch, windowsKind) {
  const all = FORMATS[platform];
  if (!all) throw new Error(`No release formats are known for ${platform}`);
  if (windowsKind && platform !== 'win32') throw new Error('Only Windows builds split by format');
  const formats = all.filter(
    (format) =>
      (!format.arch || format.arch === arch) && (!windowsKind || format.kind === windowsKind)
  );
  if (formats.length === 0) {
    throw new Error(`No release files for ${platform} are built for ${arch}`);
  }
  const stable = !version.includes('-');
  return formats
    .filter((format) => stable || !format.stableOnly)
    .map((format) => {
      const matches = names.filter((name) => format.pattern.test(name) && name.includes(version));
      if (matches.length !== 1) {
        throw new Error(
          `Expected one ${format.label} for ${version}, found ${matches.length}: ${matches.join(', ') || 'none'}`
        );
      }
      return { kind: format.kind, label: format.label, file: matches[0] };
    });
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.error) throw new Error(`${command} could not run: ${result.error.message}`);
  if (result.status !== 0) {
    const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
    throw new Error(`${command} ${args.join(' ')} exited ${result.status}\n${output}`);
  }
  return result;
}

/**
 * Runs one --smoke-test launch and fails unless it exited 0 and wrote the result the app writes
 * when its window and tray are up.
 * @param {string} what - What is being launched, for the error message.
 * @param {string} command
 * @param {string[]} args
 * @param {object} options
 * @param {string} options.resultFile - Where the app was told to write its result.
 * @param {object} [options.env] - The environment of `command`.
 * @param {number} [options.timeout]
 */
function runSmokeTest(what, command, args, { resultFile, env, timeout = LAUNCH_TIMEOUT_MS }) {
  // Its output goes straight to the log, so a launch that hangs shows how far it got.
  const result = spawnSync(command, args, { stdio: 'inherit', timeout, env: env || process.env });
  const written = fs.existsSync(resultFile) ? fs.readFileSync(resultFile, 'utf8').trim() : '';
  if (result.error?.code === 'ETIMEDOUT') {
    throw new Error(`${what} did not finish within ${Math.round(timeout / 1000)} seconds`);
  }
  if (result.error) throw new Error(`Could not launch ${what}: ${result.error.message}`);
  if (result.signal) throw new Error(`${what} was stopped by ${result.signal}`);
  if (result.status !== 0 || written !== SMOKE_OK) {
    throw new Error(
      `${what} --smoke-test exited ${result.status} with result ${JSON.stringify(written || '(none)')}`
    );
  }
}

function smokeLaunch(executable, platform) {
  if (!fs.existsSync(executable))
    throw new Error(`The app is not where it should be: ${executable}`);
  const resultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-smoke-result-'));
  const resultFile = path.join(resultDir, 'result.txt');
  const [command, args] =
    platform === 'linux'
      ? ['xvfb-run', ['-a', 'dbus-run-session', '--', executable, '--smoke-test']]
      : [executable, ['--smoke-test']];
  try {
    runSmokeTest(executable, command, args, {
      resultFile,
      env: { ...process.env, [SMOKE_TEST_RESULT_ENV]: resultFile },
    });
  } finally {
    fs.rmSync(resultDir, { recursive: true, force: true });
    if (platform === 'win32') removeRetainedWindowsProfiles();
  }
}

// The current Fedora release, from Fedora's own repository on Quay.
const RPM_SMOKE_IMAGE = 'quay.io/fedora/fedora:latest';
// Fedora has to install the package's dependencies, some 290 packages, before the launch.
const RPM_SMOKE_TIMEOUT_MS = 8 * 60 * 1000;

/**
 * The command that installs the .rpm on Fedora and starts the installed app there, in a container.
 * dnf resolves the package's dependencies as it would on someone's computer, so one Fedora cannot
 * supply fails here. The package goes in by itself first, and the app must find every library it
 * links with what that brought: Xvfb, which the launch needs, would otherwise bring some of them
 * (Mesa's, for one) and hide a dependency the package forgot. The app runs as an ordinary user,
 * with Chromium's sandbox on: Docker's default seccomp and AppArmor profiles refuse the user
 * namespace the sandbox is built from, so they are lifted for this container. --init gives the
 * container a first process that passes signals on, so stopping the command stops the container;
 * bash as the first process would ignore them.
 * @param {string} file - The .rpm.
 * @param {string} resultDir - A folder anyone can write to, where result.txt is left.
 * @param {object} [options]
 * @param {string} [options.image]
 * @param {string[]} [options.dockerArgs] - More `docker run` arguments, such as a proxy's.
 * @returns {[string, string[]]}
 */
function rpmSmokeCommand(file, resultDir, { image = RPM_SMOKE_IMAGE, dockerArgs = [] } = {}) {
  const app = `/opt/${APP_NAME}/${LINUX_EXECUTABLE}`;
  const script = [
    'dnf install -y /release/widget.rpm',
    `missing="$(ldd '${app}' | grep 'not found' || true)"`,
    'if [ -n "$missing" ]; then',
    `  echo "The package's dependencies leave ${LINUX_EXECUTABLE} without these libraries:" >&2`,
    '  echo "$missing" >&2',
    '  exit 1',
    'fi',
    // util-linux has runuser.
    'dnf install -y xorg-x11-server-Xvfb dbus-daemon util-linux',
    'useradd --create-home smoke',
    `runuser -u smoke -- env ${SMOKE_TEST_RESULT_ENV}=/result/result.txt xvfb-run -a dbus-run-session -- /usr/bin/${LINUX_EXECUTABLE} --smoke-test`,
  ].join('\n');
  return [
    'docker',
    [
      'run',
      '--rm',
      '--init',
      '--security-opt',
      'seccomp=unconfined',
      '--security-opt',
      'apparmor=unconfined',
      '--volume',
      `${file}:/release/widget.rpm:ro`,
      '--volume',
      `${resultDir}:/result`,
      ...dockerArgs,
      image,
      'bash',
      '-ec',
      script,
    ],
  ];
}

/**
 * Installs the .rpm on Fedora in a container and smoke-launches the installed app there.
 * @param {string} file - The .rpm.
 * @param {object} [options] - rpmSmokeCommand's, and:
 * @param {number} [options.timeout] - How long the container may take, in milliseconds.
 */
function smokeLaunchRpm(file, { timeout = RPM_SMOKE_TIMEOUT_MS, ...options } = {}) {
  const resultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-smoke-result-'));
  // The container's own user writes the result.
  fs.chmodSync(resultDir, 0o777);
  try {
    const [command, args] = rpmSmokeCommand(file, resultDir, options);
    runSmokeTest(`${path.basename(file)} on Fedora`, command, args, {
      resultFile: path.join(resultDir, 'result.txt'),
      timeout,
    });
  } finally {
    fs.rmSync(resultDir, { recursive: true, force: true });
  }
}

// The app cannot delete its own profile while Windows still holds its file handles, so the
// launcher removes any it left behind once it has exited. Chromium's helper processes can hold a
// cache file for a while after the launcher returns (the portable build's self-extractor returns
// as soon as the app's main process does), so a profile still locked after the retries is left for
// the runner to throw away: it is clean-up, not part of the smoke test, and must not hide or replace
// the launch's own result.
function removeRetainedWindowsProfiles(temp = os.tmpdir(), fsModule = fs) {
  const left = [];
  for (const name of fsModule.readdirSync(temp)) {
    if (!name.startsWith(SMOKE_TEST_PROFILE_PREFIX)) continue;
    try {
      fsModule.rmSync(path.join(temp, name), {
        recursive: true,
        force: true,
        maxRetries: 40,
        retryDelay: 500,
      });
    } catch (error) {
      left.push(name);
      console.warn(`Left the smoke-test profile ${name} behind: ${error.message}`);
    }
  }
  return left;
}

/** The installed app of a per-user one-click NSIS install: one folder under Programs holds it. */
function findInstalledWindowsApp() {
  const programs = path.join(process.env.LOCALAPPDATA || '', 'Programs');
  const found = fs
    .readdirSync(programs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(programs, entry.name, `${APP_NAME}.exe`))
    .filter((candidate) => fs.existsSync(candidate));
  if (found.length !== 1) {
    throw new Error(
      `Expected the installer to put one ${APP_NAME}.exe under ${programs}, found ${found.length}`
    );
  }
  return found[0];
}

/**
 * The runtime at the front of an AppImage: the ELF program that mounts the image and starts the
 * app. The image follows the program's section headers, which is how the runtime finds it too.
 * @param {Buffer} head - The start of the AppImage, at least its ELF header.
 * @returns {number} How many bytes the runtime takes.
 */
function appImageRuntimeLength(head) {
  const isElf64 =
    head.length >= 64 &&
    head.subarray(0, 4).equals(Buffer.from('\x7fELF', 'latin1')) &&
    head[4] === 2;
  // Little-endian only: x86-64 and arm64, the systems an AppImage of this app could be built for.
  if (!isElf64 || head[5] !== 1)
    throw new Error('The AppImage does not start with a 64-bit ELF runtime');
  const sectionHeaders = Number(head.readBigUInt64LE(0x28));
  const length = sectionHeaders + head.readUInt16LE(0x3a) * head.readUInt16LE(0x3c);
  if (length <= 64) throw new Error('The AppImage runtime has no section headers to measure it by');
  return length;
}

// PT_INTERP: the program header that names the loader of a program built on shared libraries.
const ELF_PROGRAM_INTERPRETER = 3;

/**
 * Whether an ELF program asks for a loader, which is to say whether it needs shared libraries
 * from the system it runs on. A static program has no such header.
 * @param {Buffer} program - A 64-bit little-endian ELF program, from its first byte.
 */
function elfNamesALoader(program) {
  const start = Number(program.readBigUInt64LE(0x20));
  const size = program.readUInt16LE(0x36);
  const count = program.readUInt16LE(0x38);
  for (let index = 0; index < count; index += 1) {
    const at = start + index * size;
    if (at + 4 > program.length) throw new Error('The AppImage runtime is cut off in its headers');
    if (program.readUInt32LE(at) === ELF_PROGRAM_INTERPRETER) return true;
  }
  return false;
}

/**
 * Fails unless the AppImage is built on the static runtime (see `toolsets` in
 * electron-builder.yml). The runtime electron-builder used before loads libfuse.so.2 by name when
 * it starts, and that name is in its program text; the static one has its FUSE code built in and
 * asks the system for no library at all.
 */
function assertAppImageNeedsNoLibfuse2(file, fsModule = fs) {
  const descriptor = fsModule.openSync(file, 'r');
  try {
    const header = Buffer.alloc(64);
    fsModule.readSync(descriptor, header, 0, header.length, 0);
    const runtime = Buffer.alloc(appImageRuntimeLength(header));
    const read = fsModule.readSync(descriptor, runtime, 0, runtime.length, 0);
    if (read !== runtime.length) throw new Error(`${file} is shorter than its own runtime`);
    const keep = 'Keep "toolsets: appimage" in electron-builder.yml on the static runtime.';
    if (runtime.includes('libfuse.so.2')) {
      throw new Error(
        `${path.basename(file)} is built on the AppImage runtime that needs libfuse2, which Ubuntu 22.04 and later do not install. ${keep}`
      );
    }
    if (elfNamesALoader(runtime)) {
      throw new Error(
        `${path.basename(file)} is built on an AppImage runtime that loads shared libraries from the system it starts on, so it can fail to start where one is missing. ${keep}`
      );
    }
  } finally {
    fsModule.closeSync(descriptor);
  }
}

function macAppExecutable(folder) {
  return path.join(folder, `${APP_NAME}.app`, 'Contents', 'MacOS', APP_NAME);
}

/**
 * Fails unless the Windows program at `file` is built for `arch`. Windows on Arm also runs x64
 * programs, so there a launch that passes does not say which build was installed.
 */
function assertWindowsProgramIsFor(file, arch) {
  const machine = peMachine(file);
  if (machine === null) throw new Error(`${file} is not a Windows program.`);
  if (machine !== WINDOWS_MACHINES[arch]) {
    const built =
      Object.keys(WINDOWS_MACHINES).find((name) => WINDOWS_MACHINES[name] === machine) ||
      `processor type 0x${machine.toString(16)}`;
    throw new Error(
      `The installer put a build for ${built} in place, not one for ${arch}: ${file}`
    );
  }
}

// Each takes the file to launch and the processor of the system it runs on.
const LAUNCHERS = {
  'nsis-setup'(file, arch = process.arch) {
    run(file, ['/S']);
    const installed = findInstalledWindowsApp();
    assertWindowsProgramIsFor(installed, arch);
    smokeLaunch(installed, 'win32');
  },
  portable(file) {
    smokeLaunch(file, 'win32');
  },
  dmg(file) {
    const mount = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-dmg-'));
    run('hdiutil', ['attach', file, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount]);
    try {
      smokeLaunch(macAppExecutable(mount), 'darwin');
    } finally {
      run('hdiutil', ['detach', mount, '-force']);
    }
  },
  'mac-zip'(file) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-zip-'));
    try {
      // ditto keeps the bundle's symlinks and signature intact, as the updater's unpacking does.
      run('ditto', ['-x', '-k', file, folder]);
      smokeLaunch(macAppExecutable(folder), 'darwin');
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  },
  appimage(file) {
    assertAppImageNeedsNoLibfuse2(file);
    fs.chmodSync(file, 0o755);
    smokeLaunch(file, 'linux');
  },
  deb(file) {
    run('sudo', ['apt-get', 'install', '-y', '--no-install-recommends', file]);
    smokeLaunch(`/usr/bin/${LINUX_EXECUTABLE}`, 'linux');
  },
  rpm(file) {
    const cache = process.env.RPM_SMOKE_CACHE === 'widget-dnf';
    smokeLaunchRpm(file, {
      dockerArgs: cache ? ['--volume', 'widget-dnf:/var/cache/libdnf5'] : [],
    });
  },
  'arch-tarball'(file) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-widget-arch-'));
    try {
      run('tar', ['-xzf', file, '-C', folder]);
      smokeLaunch(path.join(folder, 'linux-unpacked', LINUX_EXECUTABLE), 'linux');
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  },
};

function smokeLaunchRelease(
  distDir,
  version,
  platform = process.platform,
  arch = process.arch,
  group
) {
  const names = fs
    .readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  // Validate the full set before dividing the work between the host and Fedora.
  const linux = platform === 'linux' && group;
  if (linux && !['host', 'fedora'].includes(group))
    throw new Error(`Unknown Linux group: ${group}`);
  const all = planLaunches(platform, names, version, arch, linux ? undefined : group);
  const plan = linux ? all.filter(({ kind }) => (kind === 'rpm') === (group === 'fedora')) : all;
  for (const launch of plan) {
    console.log(`::group::Smoke launch ${launch.label}: ${launch.file}`);
    try {
      LAUNCHERS[launch.kind](path.resolve(distDir, launch.file), arch);
    } finally {
      console.log('::endgroup::');
    }
    console.log(`${launch.label} started and passed its smoke test.`);
  }
  return plan;
}

if (require.main === module) {
  const [distDir, version, group] = process.argv.slice(2);
  if (!distDir || !version) {
    console.error('Usage: node scripts/smoke-launch-release.cjs <dist dir> <version>');
    process.exit(2);
  }
  try {
    smokeLaunchRelease(distDir, version, process.platform, process.arch, group);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = {
  LAUNCHERS,
  appImageRuntimeLength,
  assertWindowsProgramIsFor,
  assertAppImageNeedsNoLibfuse2,
  planLaunches,
  removeRetainedWindowsProfiles,
  rpmSmokeCommand,
  smokeLaunchRelease,
  smokeLaunchRpm,
};
