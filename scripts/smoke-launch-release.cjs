#!/usr/bin/env node
'use strict';

/**
 * Smoke-launches every file of a release build that people download and run, on the system the
 * build job runs on.
 *
 *   node scripts/smoke-launch-release.cjs <dist dir> <version>
 *
 * Windows: the Setup.exe is installed silently and the installed app launched, then the portable
 * .exe is launched. macOS: the app is launched from the mounted .dmg and from the update .zip.
 * Linux: the AppImage is launched, the .deb installed with apt and launched, and on a stable
 * release the Arch tarball unpacked and launched. Each launch is the app's own --smoke-test, which
 * opens it on a throwaway profile and quits once the window and tray are up. It passes only when
 * the app exits 0 and wrote HA_WIDGET_SMOKE_TEST_OK to the result file it is given, so a launcher
 * that hides the app's exit code or output (the portable build's self-extractor) cannot pass by
 * accident.
 *
 * Linux needs xvfb-run and dbus-run-session; the release workflow installs them, FUSE for the
 * AppImage, and lifts Ubuntu's AppArmor block on unprivileged user namespaces, so the AppImage and
 * the tarball start with Chromium's sandbox on, as they do on Fedora or Arch.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  SMOKE_TEST_PROFILE_PREFIX,
  SMOKE_TEST_RESULT_ENV,
} = require('../src/smoke-test-profile.cjs');

const APP_NAME = 'HA Desktop Widget';
const LINUX_EXECUTABLE = 'home-assistant-widget';
const SMOKE_OK = 'HA_WIDGET_SMOKE_TEST_OK';
const LAUNCH_TIMEOUT_MS = 120000;

const FORMATS = {
  win32: [
    { kind: 'nsis-setup', label: 'Windows installer', pattern: /-win-x64-Setup\.exe$/ },
    { kind: 'portable', label: 'Windows portable', pattern: /-win-x64-Portable\.exe$/ },
  ],
  darwin: [
    { kind: 'dmg', label: 'macOS disk image', pattern: /-universal\.dmg$/ },
    { kind: 'mac-zip', label: 'macOS update zip', pattern: /-universal-mac\.zip$/ },
  ],
  linux: [
    { kind: 'appimage', label: 'AppImage', pattern: /-linux-x86_64\.AppImage$/ },
    { kind: 'deb', label: 'Debian package', pattern: /-linux-amd64\.deb$/ },
    {
      kind: 'arch-tarball',
      label: 'Arch tarball',
      pattern: /-linux-x64\.tar\.gz$/,
      stableOnly: true,
    },
  ],
};

/** Which files to launch: one per downloadable format of `platform`, found by name in `names`. */
function planLaunches(platform, names, version) {
  const formats = FORMATS[platform];
  if (!formats) throw new Error(`No release formats are known for ${platform}`);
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
    const result = spawnSync(command, args, {
      encoding: 'utf8',
      timeout: LAUNCH_TIMEOUT_MS,
      env: { ...process.env, [SMOKE_TEST_RESULT_ENV]: resultFile },
    });
    process.stdout.write(result.stdout || '');
    process.stderr.write(result.stderr || '');
    const written = fs.existsSync(resultFile) ? fs.readFileSync(resultFile, 'utf8').trim() : '';
    if (result.error) throw new Error(`Could not launch ${executable}: ${result.error.message}`);
    if (result.signal) throw new Error(`${executable} was stopped by ${result.signal}`);
    if (result.status !== 0 || written !== SMOKE_OK) {
      throw new Error(
        `${executable} --smoke-test exited ${result.status} with result ${JSON.stringify(written || '(none)')}`
      );
    }
  } finally {
    fs.rmSync(resultDir, { recursive: true, force: true });
    if (platform === 'win32') removeRetainedWindowsProfiles();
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

function macAppExecutable(folder) {
  return path.join(folder, `${APP_NAME}.app`, 'Contents', 'MacOS', APP_NAME);
}

const LAUNCHERS = {
  'nsis-setup'(file) {
    run(file, ['/S']);
    smokeLaunch(findInstalledWindowsApp(), 'win32');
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
    fs.chmodSync(file, 0o755);
    smokeLaunch(file, 'linux');
  },
  deb(file) {
    run('sudo', ['apt-get', 'install', '-y', '--no-install-recommends', file]);
    smokeLaunch(`/usr/bin/${LINUX_EXECUTABLE}`, 'linux');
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

function smokeLaunchRelease(distDir, version, platform = process.platform) {
  const names = fs
    .readdirSync(distDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  const plan = planLaunches(platform, names, version);
  for (const launch of plan) {
    console.log(`::group::Smoke launch ${launch.label}: ${launch.file}`);
    try {
      LAUNCHERS[launch.kind](path.resolve(distDir, launch.file));
    } finally {
      console.log('::endgroup::');
    }
    console.log(`${launch.label} started and passed its smoke test.`);
  }
  return plan;
}

if (require.main === module) {
  const [distDir, version] = process.argv.slice(2);
  if (!distDir || !version) {
    console.error('Usage: node scripts/smoke-launch-release.cjs <dist dir> <version>');
    process.exit(2);
  }
  try {
    smokeLaunchRelease(distDir, version);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

module.exports = { planLaunches, removeRetainedWindowsProfiles, smokeLaunchRelease };
