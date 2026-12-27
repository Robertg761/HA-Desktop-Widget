/** @jest-environment node */
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createInstaller, platformKey } = require('../../src/home-scan/installer.cjs');
const { createVideoMatcher } = require('../../src/home-scan/engine.cjs');
const packages = require('../../src/home-scan/runtime.json');

let directory;
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hadw-install-test-'));
});
afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));
const payload = Buffer.from('bounded-asset');
const artifacts = ['python', 'numpy', 'pycolmap'].map((name) => ({
  url: 'https://packages.invalid/' + name,
  size: payload.length,
  sha256: createHash('sha256').update(payload).digest('hex'),
}));
function stub(overrides = {}) {
  const run = jest.fn(async (_, args, { cwd }) => {
    if (args.includes('-xzf')) {
      fs.mkdirSync(path.join(cwd, 'python', 'bin'), { recursive: true });
      fs.writeFileSync(path.join(cwd, 'python', 'bin', 'python3'), 'stub');
    }
  });
  const request = jest.fn(async (url) => ({
    ok: true,
    url,
    body: [payload.subarray(0, 4), payload.subarray(4)],
  }));
  return {
    installer: createInstaller({
      directory,
      platform: 'linux-x64',
      request,
      artifacts,
      run,
      ...overrides,
    }),
    run,
    request,
  };
}

test('static, versioned manifests use HTTPS sources, exact lengths and SHA-256 pins', () => {
  expect(Object.keys(packages).sort()).toEqual([
    'darwin-arm64',
    'darwin-x64',
    'linux-x64',
    'win32-x64',
  ]);
  for (const downloads of Object.values(packages)) {
    expect(downloads).toHaveLength(3);
    for (const [index, file] of downloads.entries()) {
      const url = new URL(file.url);
      expect(url.origin).toBe(index ? 'https://files.pythonhosted.org' : 'https://github.com');
      expect(url.search).toBe('');
      expect(url.pathname).toMatch(
        index
          ? /cp312-cp312-.*\.whl$/
          : /astral-sh\/python-build-standalone\/releases\/download\/.*install_only_stripped.tar.gz$/
      );
      expect(file.size).toBeGreaterThan(1000000);
      expect(file.size).toBeLessThan(45000000);
      expect(file.sha256).toMatch(/^[\da-f]{64}$/);
    }
  }
});
test.each([
  ['darwin', 'arm64', '22.4.0', undefined],
  ['darwin', 'arm64', '23.1.0', 'darwin-arm64'],
  ['darwin', 'x64', '22.4.0', 'darwin-x64'],
  ['darwin', 'x64', '21.4.0', undefined],
  ['linux', 'arm64', '6.2.0', undefined],
  ['linux', 'x64', '6.2.0', 'linux-x64'],
  ['win32', 'arm64', '10.0.19041', undefined],
  ['win32', 'arm64', '10.0.22631', 'win32-x64'],
  ['win32', 'x64', '10.0.19041', 'win32-x64'],
])('only offers a matching runtime on %s %s %s', (os, arch, release, expected) => {
  expect(packages[platformKey(os, arch, release)]).toBe(packages[expected]);
});
test('the packaged widget never depends on the development environment or relative overrides', () => {
  const matcher = createVideoMatcher({
    directory,
    packaged: true,
    override: 'node_modules/.cache/home-scan/bin/python3',
  });
  expect(matcher.available()).toBe(false);
  expect(matcher.status()).toMatchObject({ ready: false, installing: false, received: 0 });
  expect(fs.readdirSync(directory)).toEqual([]);
  matcher.close();
  const local = createVideoMatcher({ directory, packaged: true, override: process.execPath });
  expect(local.available()).toBe(true);
  expect(local.install()).toMatchObject({ ready: true, installing: false, received: 0 });
  local.close();
});
test('a missing helper cannot auto-resume a clip or trigger a redundant runtime download', () => {
  const exists = fs.existsSync;
  const lookup = jest
    .spyOn(fs, 'existsSync')
    .mockImplementation((file) =>
      path.basename(file) === 'reconstruct.py' ? false : exists(file)
    );
  try {
    const matcher = createVideoMatcher({ directory, packaged: true, override: process.execPath });
    expect(matcher.available()).toBe(false);
    expect(matcher.status()).toMatchObject({ ready: false, supported: false });
    expect(matcher.install()).toMatchObject({ ready: false, installing: false, received: 0 });
    matcher.close();
  } finally {
    lookup.mockRestore();
  }
});
test('unsupported machines never start a download, including when a renderer supplies arguments', () => {
  const request = jest.fn();
  const installer = createInstaller({ directory, platform: 'unsupported', request });
  expect(installer.start('https://example.invalid')).toMatchObject({
    installing: false,
    supported: false,
  });
  expect(request).not.toHaveBeenCalled();
});
test('stages and probes once, ignores caller arguments and recognizes the result on restart', async () => {
  const { installer, request, run } = stub();
  expect(installer.status().ready).toBe(false);
  expect(request).not.toHaveBeenCalled();
  expect(installer.start({ url: 'http://example.invalid' }).installing).toBe(true);
  installer.start();
  await installer.settled();
  expect(request.mock.calls.map(([url]) => url)).toEqual(artifacts.map((f) => f.url));
  expect(request.mock.calls[0][1]).toMatchObject({
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  expect(run).toHaveBeenCalledTimes(3);
  for (const [binary, args, opts] of run.mock.calls) {
    expect(path.isAbsolute(binary)).toBe(true);
    expect(opts.windowsHide).toBe(true);
    expect(opts.shell).toBeUndefined();
    expect(opts.env).not.toHaveProperty('PYTHONPATH');
    expect(path.dirname(opts.cwd)).toBe(directory);
    expect(args.join(' ')).not.toMatch(/pip|https?:/);
  }
  expect(run.mock.calls[1][1].slice(0, 3)).toEqual(['-I', '-S', '-c']);
  expect(run.mock.calls[2][1][2]).toContain('import numpy, pycolmap');
  expect(installer.status()).toMatchObject({
    ready: true,
    installing: false,
    error: '',
    received: 3 * payload.length,
  });
  expect(fs.readdirSync(directory)).toHaveLength(1);
  expect(stub().installer.ready()).toBe(true);
  installer.start();
  expect(request).toHaveBeenCalledTimes(3);
});
test.each([
  ['corruption', { body: [Buffer.alloc(payload.length)] }],
  ['truncation', { body: [payload.subarray(0, 3)] }],
  ['oversize', { body: [payload, payload] }],
  ['HTTP error', { ok: false }],
  ['insecure final url', { url: 'http://invalid' }],
])('rejects %s, never executes partial packages and cleans up', async (_, failure) => {
  const { installer, run } = stub({
    request: async (url) => ({ url, ok: true, body: [payload], ...failure }),
  });
  installer.start();
  await installer.settled();
  expect(installer.status()).toMatchObject({ error: 'install', ready: false, installing: false });
  expect(run).not.toHaveBeenCalled();
  expect(fs.readdirSync(directory)).toEqual([]);
});
test('a broken native library leaves no installed marker and permits a clean retry', async () => {
  const { installer, run } = stub();
  run
    .mockImplementationOnce(async (_, args, { cwd }) => {
      fs.mkdirSync(path.join(cwd, 'python', 'bin'), { recursive: true });
      fs.writeFileSync(path.join(cwd, 'python', 'bin', 'python3'), 'stub');
    })
    .mockResolvedValueOnce()
    .mockRejectedValueOnce(new Error('ImportError'));
  installer.start();
  await installer.settled();
  expect(installer.status().ready).toBe(false);
  expect(fs.readdirSync(directory)).toEqual([]);
  installer.start();
  await installer.settled();
  expect(installer.status().ready).toBe(true);
});
test('cancels an outstanding download, cleans up and does not show a false failure', async () => {
  let notify;
  const started = new Promise((resolve) => {
    notify = resolve;
  });
  const { installer, run } = stub({
    request: (_, { signal }) =>
      new Promise((_, reject) => {
        notify();
        signal.addEventListener('abort', () => reject(new Error('canceled')), { once: true });
      }),
  });
  installer.start();
  await started;
  await installer.cancel();
  expect(run).not.toHaveBeenCalled();
  expect(installer.status()).toMatchObject({ installing: false, error: '', ready: false });
  expect(fs.readdirSync(directory)).toEqual([]);
});
