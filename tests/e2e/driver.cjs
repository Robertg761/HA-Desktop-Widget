const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const electron = require('electron');

async function waitFor(label, check, timeout = 10000) {
  const end = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await sleep(75);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}

async function connect(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
  let id = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const reply = JSON.parse(data);
    pending.get(reply.id)?.(reply);
  };
  socket.onclose = () => {
    for (const finish of pending.values()) finish({ error: { message: 'Page closed' } });
  };
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const key = ++id;
      const timer = setTimeout(() => finish({ error: { message: 'Timed out' } }), 8000);
      function finish({ error, result }) {
        clearTimeout(timer);
        pending.delete(key);
        if (error) reject(new Error(method + ': ' + error.message));
        else resolve(result);
      }
      pending.set(key, finish);
      socket.send(JSON.stringify({ id: key, method, params }));
    });
  }
  async function evaluate(expression) {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails)
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  }
  // Xvfb has no window manager to grant keyboard focus.
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  const wait = (expression, timeout) =>
    waitFor(expression, () => evaluate('!!(' + expression + ')'), timeout);
  return {
    evaluate,
    wait,
    send,
    async click(selector) {
      const element = 'document.querySelector(' + JSON.stringify(selector) + ')';
      await wait(element);
      await evaluate(element + '.click()');
    },
    close: () => socket.close(),
  };
}

async function launch(t, config) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hadw-e2e-'));
  const file = path.join(profile, 'config.json');
  const pages = [];
  const env = {
    ...process.env,
    XDG_STATE_HOME: path.join(profile, 'state'),
    XDG_CONFIG_HOME: path.join(profile, 'config'),
    XDG_DATA_HOME: path.join(profile, 'data'),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  if (config) fs.writeFileSync(file, JSON.stringify(config));
  const app = spawn(
    electron,
    [
      '.',
      '--user-data-dir=' + profile,
      '--remote-debugging-port=0',
      '--password-store=basic',
      ...(process.platform === 'linux' && env.DISPLAY ? ['--ozone-platform=x11'] : []),
    ],
    {
      cwd: path.resolve(__dirname, '../..'),
      env,
      stdio: ['ignore', 'inherit', 'pipe'],
      detached: process.platform !== 'win32',
    }
  );
  const exited = new Promise((resolve) => app.once('close', resolve));
  // A tray app can survive SIGTERM. Keep its renderers in a private process
  // group so escalation never targets another Electron session.
  function killGroup() {
    if (!app.pid) return;
    if (process.platform === 'win32') return app.kill('SIGKILL');
    try {
      process.kill(-app.pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  function interrupt() {
    killGroup();
    process.exit(1);
  }
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  process.on('exit', killGroup);
  t.after(async () => {
    pages.forEach((page) => page.close());
    app.kill();
    await Promise.race([exited, sleep(1500, undefined, { ref: false })]);
    killGroup();
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    process.off('exit', killGroup);
    await exited;
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  });
  await once(app, 'spawn');
  let port;
  let output = '';
  app.stderr.on('data', (chunk) => {
    output = (output + chunk).slice(-4096);
    port ??= /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(output)?.[1];
  });
  await waitFor(
    'Electron debugging port',
    () => {
      if (app.exitCode !== null || app.signalCode)
        throw new Error('Electron exited during startup: ' + output);
      return port;
    },
    30000
  );
  async function targets() {
    const response = await fetch('http://127.0.0.1:' + port + '/json/list', {
      signal: AbortSignal.timeout(5000),
    });
    return (await response.json()).filter(
      (entry) => entry.type === 'page' && entry.url.includes('index.html')
    );
  }
  async function pageFor(match) {
    const target = await waitFor(
      'window matching ' + match,
      async () => (await targets()).find(match),
      30000
    );
    const page = await connect(target);
    pages.push(page);
    return page;
  }
  return {
    pageFor,
    targets,
    readConfig: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    main: await pageFor((entry) => !entry.url.includes('mode=')),
  };
}

module.exports = { launch, waitFor };
