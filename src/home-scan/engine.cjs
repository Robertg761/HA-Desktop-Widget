/* global process, __dirname, setTimeout, clearTimeout */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { isUint8Array } = require('node:util').types;
const root = path.join(__dirname, '../..');
const enginePath = path.join(
  root,
  'node_modules',
  '.cache',
  'home-scan',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3'
);
const script = path.join(__dirname, 'reconstruct.py');

// Ordinary video is decoded in Chromium. Only small, independently re-encoded
// JPEGs cross IPC. The helper gets no filenames, commands or URLs from a phone.
function smallJpeg(data) {
  // The JPEG preview must have an ordinary, bounded frame header before the
  // compressed scan. Reject oversized dimensions even in a tiny IPC payload.
  for (let at = 2; at + 9 < data.length && data[at] === 255;) {
    const marker = data[at + 1];
    const length = data[at + 2] * 256 + data[at + 3];
    if (length < 2 || at + length + 2 > data.length || marker === 0xda) return false;
    if (marker === 0xc0 || marker === 0xc2) {
      const height = data[at + 5] * 256 + data[at + 6];
      const width = data[at + 7] * 256 + data[at + 8];
      return length >= 8 && width > 0 && height > 0 && width <= 960 && height <= 960;
    }
    at += length + 2;
  }
  return false;
}

function validFrames(frames) {
  if (!Array.isArray(frames) || frames.length < 8 || frames.length > 180) return false;
  let size = 0;
  return Array.from(frames).every((frame) => {
    if (
      !isUint8Array(frame) ||
      frame.length < 64 ||
      frame.length > 768 * 1024 ||
      frame[0] !== 255 ||
      frame[1] !== 216 ||
      frame[2] !== 255 ||
      frame[frame.length - 2] !== 255 ||
      frame[frame.length - 1] !== 217 ||
      !smallJpeg(frame)
    )
      return false;
    size += frame.length;
    return size <= 40 * 1024 * 1024;
  });
}

function createRoomEngine({
  enabled = false,
  python = enginePath,
  entry = script,
  launch = spawn,
} = {}) {
  let active = null;
  const executable = () => (typeof python === 'function' ? python() : python);
  const available = () => {
    const binary = enabled && executable();
    return !!binary && fs.existsSync(binary) && fs.existsSync(entry);
  };

  function cancel(owner) {
    if (active && (!owner || owner === active.owner)) active.cancel();
  }

  // The event loop may end before an interrupted job's asynchronous finally
  // block gets a turn. Do the same cleanup synchronously only at app exit.
  function close() {
    cancel();
    if (active?.workspace) {
      try {
        fs.rmSync(active.workspace, { force: true, recursive: true });
      } catch {
        /* Best effort during shutdown. */
      }
    }
  }

  async function run(owner, frames) {
    if (!available()) return { error: 'unavailable' };
    const binary = executable();
    if (!validFrames(frames)) return { error: 'frames' };
    if (active) return { error: 'busy' };
    const job = {
      owner,
      canceled: false,
      child: null,
      cancel() {
        job.canceled = true;
        job.child?.kill('SIGKILL');
      },
    };
    active = job;
    const cleanup = () => job.cancel();
    owner.once('destroyed', cleanup);
    owner.once('render-process-gone', cleanup);
    owner.once('did-start-navigation', cleanup);
    let workspace;
    const deadline = setTimeout(cleanup, 4 * 60 * 1000);
    try {
      workspace = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'hadw-room-'));
      job.workspace = workspace;
      // Python cannot read into Electron's ASAR. Materialize only our fixed
      // helper, in the same private directory as the frames.
      const worker = path.join(workspace, 'reconstruct.py');
      await fs.promises.writeFile(worker, await fs.promises.readFile(entry), { mode: 0o600 });
      const images = path.join(workspace, 'frames');
      await fs.promises.mkdir(images, { mode: 0o700 });
      for (let i = 0; i < frames.length; i++) {
        if (job.canceled) return { error: 'canceled' };
        await fs.promises.writeFile(
          path.join(images, String(i).padStart(4, '0') + '.jpg'),
          frames[i],
          { mode: 0o600 }
        );
      }
      if (job.canceled) return { error: 'canceled' };
      return await new Promise((resolve) => {
        const child = launch(binary, ['-I', worker], {
          cwd: workspace,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'ignore'],
          env: {
            ...Object.fromEntries(
              [
                'SystemRoot',
                'WINDIR',
                'TEMP',
                'TMP',
                'TMPDIR',
                'HOME',
                'USERPROFILE',
                'PATH',
                'LANG',
                'LC_ALL',
              ]
                .filter((k) => process.env[k])
                .map((k) => [k, process.env[k]])
            ),
            OPENBLAS_NUM_THREADS: '1',
            VECLIB_MAXIMUM_THREADS: '1',
            OMP_NUM_THREADS: '2',
          },
        });
        job.child = child;
        let output = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
          if (job.canceled) return;
          output += chunk;
          if (output.length > 512 * 1024) job.cancel();
        });
        child.on('error', () => resolve({ error: 'engine' }));
        child.on('close', (code) => {
          if (job.canceled) return resolve({ error: 'canceled' });
          if (code !== 0) return resolve({ error: 'engine' });
          try {
            resolve(JSON.parse(output));
          } catch {
            resolve({ error: 'engine' });
          }
        });
      });
    } catch {
      return { error: 'engine' };
    } finally {
      clearTimeout(deadline);
      owner.removeListener('destroyed', cleanup);
      owner.removeListener('render-process-gone', cleanup);
      owner.removeListener('did-start-navigation', cleanup);
      if (workspace)
        await fs.promises
          .rm(workspace, { force: true, recursive: true, maxRetries: 3 })
          .catch(() => {});
      active = null;
    }
  }
  return { available, cancel, close, run };
}
// A source checkout can keep using its development environment. A packaged
// installation uses only its own private runtime or an explicit local override.
function createVideoMatcher({ directory, packaged, override }) {
  const preferred =
    override && path.isAbsolute(override) ? override : !packaged ? enginePath : null;
  const provided = () => !!preferred && fs.existsSync(preferred);
  const installer = require('./installer.cjs').createInstaller({ directory, provided });
  const engine = createRoomEngine({
    enabled: true,
    python: () => (provided() ? preferred : installer.ready() ? installer.python : undefined),
  });
  function status() {
    const report = installer.status();
    // A damaged installation must not repeatedly resume the same import
    // just because its interpreter is still present.
    if (!fs.existsSync(script)) return { ...report, ready: false, supported: false };
    return report;
  }
  return {
    ...engine,
    status,
    install: () => (fs.existsSync(script) ? installer.start() : status()),
    cancelInstall: installer.cancel,
    close() {
      installer.close();
      engine.close();
    },
  };
}
module.exports = { enginePath, createRoomEngine, createVideoMatcher, validFrames };
