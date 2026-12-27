/* global process, AbortController, clearTimeout, setTimeout */
// Optional local CPU matcher. The reviewed manifest is part of the application.
// Nothing in the renderer, the phone, or a backup can select a package, URL,
// path or command line. Downloads never include any home or session data.
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const packages = require('./runtime.json');

function platformKey(platform = process.platform, arch = process.arch, release = os.release()) {
  const major = Number(release.split('.')[0]);
  if (platform === 'darwin' && major < (arch === 'arm64' ? 23 : 22)) return '';
  if (platform === 'win32' && arch === 'arm64' && Number(release.split('.')[2]) >= 22000)
    return 'win32-x64';
  return platform + '-' + arch;
}
function tarBinary() {
  if (process.platform === 'win32')
    return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  return fs.existsSync('/usr/bin/tar') ? '/usr/bin/tar' : '/bin/tar';
}

async function download(request, file, destination, signal, progress) {
  const response = await request(file.url, {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok || !response.body || !response.url?.startsWith('https://'))
    throw new Error('download');
  const hash = createHash('sha256');
  let total = 0;
  async function* checked() {
    for await (const part of response.body) {
      total += part.byteLength;
      if (total > file.size) throw new Error('size');
      hash.update(part);
      progress(part.byteLength);
      yield part;
    }
  }
  await pipeline(checked(), fs.createWriteStream(destination, { mode: 0o600, flags: 'wx' }), {
    signal,
  });
  if (total !== file.size || hash.digest('hex') !== file.sha256) throw new Error('checksum');
}

// The two pinned wheels are self-contained. No package manager, dependency
// discovery, online install hooks or global site-packages are involved.
const unpack = `
import sysconfig, zipfile
from pathlib import Path
site = Path(sysconfig.get_path("platlib")).resolve()
if not site.is_relative_to(Path.cwd().resolve() / "python"):
    raise ValueError("runtime location")
for name in ["numpy.whl", "pycolmap.whl"]:
    with zipfile.ZipFile(name) as wheel:
        for member in wheel.namelist():
            if not (site / member).resolve().is_relative_to(site):
                raise ValueError("wheel location")
        wheel.extractall(site)
`;
const probe =
  'import numpy, pycolmap; assert numpy.__version__ == "2.3.5" and pycolmap.__version__ in ("3.13.0", "3.12.5")';
const names = ['runtime.tar.gz', 'numpy.whl', 'pycolmap.whl'];
const execute = promisify(execFile);

function createInstaller({
  directory,
  provided = () => false,
  platform = platformKey(),
  artifacts = packages[platform],
  request = globalThis.fetch,
  run = execute,
}) {
  const bytes = artifacts?.reduce((sum, file) => sum + file.size, 0) || 0;
  const version = createHash('sha256')
    .update(JSON.stringify(artifacts || []))
    .digest('hex')
    .slice(0, 16);
  const root = path.join(directory, 'runtime-' + version);
  const executable = platform.startsWith('win32') ? 'python.exe' : 'bin/python3';
  const python = path.join(root, executable);
  const ready = () =>
    provided() || (fs.existsSync(python) && fs.existsSync(path.join(root, '.installed')));
  let job,
    received = 0,
    error = '';
  function status() {
    return {
      ready: ready(),
      supported: !!artifacts && !!request && fs.existsSync(tarBinary()),
      bytes,
      received,
      installing: !!job,
      error,
    };
  }
  async function install(active) {
    const { signal } = active.controller;
    const deadline = setTimeout(() => active.controller.abort(), 12 * 60 * 1000);
    try {
      await fs.promises.mkdir(directory, { recursive: true, mode: 0o700 });
      const stage = await fs.promises.mkdtemp(path.join(directory, '.install-'));
      active.stage = stage;
      for (const [i, file] of artifacts.entries()) {
        signal.throwIfAborted();
        await download(request, file, path.join(stage, names[i]), signal, (amount) => {
          received += amount;
        });
      }
      const options = {
        cwd: stage,
        windowsHide: true,
        signal,
        timeout: 120000,
        maxBuffer: 512 * 1024,
        env: Object.fromEntries(
          ['SystemRoot', 'WINDIR', 'PATH', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG']
            .filter((k) => process.env[k])
            .map((k) => [k, process.env[k]])
        ),
      };
      signal.throwIfAborted();
      await run(tarBinary(), ['-xzf', names[0]], options);
      const source = path.join(stage, 'python');
      const binary = path.join(source, executable);
      await run(binary, ['-I', '-S', '-c', unpack], options);
      await run(binary, ['-I', '-c', probe], options);
      await fs.promises.writeFile(path.join(source, '.installed'), version, { mode: 0o600 });
      signal.throwIfAborted();
      if (!ready()) {
        // Only a previously incomplete installation can occupy this path.
        if (fs.existsSync(root)) await fs.promises.rename(root, path.join(stage, 'old'));
        await fs.promises.rename(source, root);
      }
    } catch {
      error = active.canceled ? '' : 'install';
    } finally {
      clearTimeout(deadline);
      if (active.stage)
        await fs.promises
          .rm(active.stage, { recursive: true, force: true, maxRetries: 3 })
          .catch(() => {});
      job = null;
    }
  }
  function start() {
    if (!job && !ready() && status().supported) {
      error = '';
      received = 0;
      job = { controller: new AbortController(), canceled: false };
      job.done = install(job);
    }
    return status();
  }
  function cancel() {
    if (job) {
      job.canceled = true;
      job.controller.abort();
    }
    return job?.done;
  }
  function close() {
    cancel();
    if (job?.stage) {
      try {
        fs.rmSync(job.stage, { recursive: true, force: true });
      } catch {
        /* best effort during shutdown */
      }
    }
  }
  return { python, ready, status, start, cancel, close, settled: () => job?.done };
}
module.exports = { createInstaller, platformKey, download };
