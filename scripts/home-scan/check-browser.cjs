/* global window, document, MediaDevices, location */
// Optional integration test. Both browser processes are headless, including the
// desktop renderer. No Electron window, webcam, user profile or HA connection.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { build } = require('vite');
const { chromium, webkit, devices } = require('playwright');
const jsQR = require('jsqr');
const { createCaptureSessions } = require('../../src/home-scan/session.cjs');
const { createRoomEngine } = require('../../src/home-scan/engine.cjs');
const { scannerAssets } = require('./build-scanner.cjs');

const root = path.resolve(__dirname, '../..');
const origin = process.argv.includes('--hosted')
  ? 'https://scan.hadesktopwidget.com'
  : 'http://127.0.0.1:8791';
const fixture = path.join(root, 'out/home-scan/test-room.mp4');
const retry = process.argv.includes('--retry');
const modes = process.argv.includes('--outline-only') ? [] : ['capture', 'disconnect'];
if (!process.argv.includes('--hosted') || process.argv.includes('--outline-only'))
  modes.push('outline', 'outline-file');
if (process.argv.includes('--file') || retry) modes.push('file');
if (process.argv.includes('--walk')) modes.push('walk');
const matching = modes.includes('file') || modes.includes('walk');
const engine = createRoomEngine({
  enabled: matching,
  python: process.env.HADW_SCAN_PYTHON || undefined,
});
const assets = new Set(Object.keys(scannerAssets()));

async function bundleDesktop() {
  const result = await build({
    configFile: false,
    root,
    logLevel: 'error',
    build: {
      write: false,
      lib: { entry: path.join(root, 'src/home-scan/desktop.js'), name: 'scan', formats: ['iife'] },
    },
  });
  const output = Array.isArray(result) ? result[0].output : result.output;
  return output.find((entry) => entry.isEntry).code;
}

// Model just the preload bridge. The widget draws its own QR, checks the clip,
// computes the outline and (with --file or --walk) runs the real solver.
async function scanCode(desktop, file, bundle) {
  const owner = new EventEmitter();
  const sessions = createCaptureSessions({ hostedOrigin: origin, env: {} });
  await desktop.goto(pathToFileURL(file).href);
  await desktop.addScriptTag({ content: bundle });
  await desktop.exposeFunction('startCapture', () => sessions.start(owner));
  await desktop.exposeFunction('matchFrames', (frames) =>
    engine.run(
      owner,
      frames.map((frame) => Buffer.from(frame, 'base64'))
    )
  );
  await desktop.evaluate((ready) => {
    const base64 = (frame) => {
      let data = '';
      for (let i = 0; i < frame.length; i += 8192)
        data += String.fromCharCode(...frame.subarray(i, i + 8192));
      return btoa(data);
    };
    window.scan.openHome({
      api: {
        startRoomCapture: window.startCapture,
        roomEngineReady: async () => ready,
        reconstructRoom: (frames) => {
          window.matcherCalled = true;
          return window.matchFrames(frames.map(base64));
        },
      },
    });
  }, engine.available());
  await desktop.locator('#hs-start').click();
  const { size, pixels } = await desktop.locator('.hs-qr').evaluate((node) => ({
    size: node.width,
    pixels: Array.from(node.getContext('2d').getImageData(0, 0, node.width, node.height).data),
  }));
  const url = jsQR(new Uint8ClampedArray(pixels), size, size)?.data;
  assert.ok(
    url?.startsWith(origin + '/#v1.en.'),
    'Expected a one-use QR from the configured service'
  );
  return url;
}

// The camera and orientation events are synthetic. Encoding, feedback, review
// and transport all run in the phone browser using the real Web APIs.
function camera(checkPermissions) {
  const clip = window.testClip;
  const canvas = document.createElement('canvas');
  canvas.width = clip?.videoWidth || 480;
  canvas.height = clip?.videoHeight || 640;
  const ctx = canvas.getContext('2d');
  let lit = false;
  setInterval(() => {
    if (clip) {
      ctx.drawImage(clip, 0, 0);
      return;
    }
    ctx.fillStyle = lit ? '#ccc' : '#000';
    ctx.fillRect(0, 0, 480, 640);
    if (!lit) return;
    ctx.fillStyle = '#445';
    for (let x = 0; x < 480; x += 36) ctx.fillRect(x, 24, 16, 590);
  }, 1000 / 24);
  let cameraDenied = checkPermissions;
  window.streams = [];
  window.allowMotion = !checkPermissions && !clip;
  Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
    value: async (options) => {
      if (options.audio !== false) throw new Error('Unexpected audio request');
      if (cameraDenied) {
        cameraDenied = false;
        throw new Error('Camera permission denied');
      }
      const stream = canvas.captureStream(24);
      window.streams.push(stream);
      return stream;
    },
  });
  Object.defineProperty(window, 'DeviceOrientationEvent', {
    value: { requestPermission: async () => (window.allowMotion ? 'granted' : 'denied') },
  });
  window.aim = (alpha, beta = 55) => {
    lit = true;
    window.dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha, beta, gamma: 0 }));
  };
}

// A video selected from the library bypasses MediaRecorder. Replay the same
// fixture through the simulated camera to exercise the browser's recorder,
// container timestamps, live guide and video-only import without any marks.
async function walk(phone, desktop) {
  await phone.evaluate(() => {
    const input = document.createElement('input');
    input.id = 'test-camera-source';
    input.type = 'file';
    input.hidden = true;
    document.body.append(input);
  });
  const input = phone.locator('#test-camera-source');
  await input.setInputFiles(fixture);
  await input.evaluate((source) => {
    const clip = document.createElement('video');
    clip.playsInline = true;
    clip.muted = true;
    clip.preload = 'auto';
    window.testClip = clip;
    clip.src = URL.createObjectURL(source.files[0]);
    source.remove();
  });
  await phone.waitForFunction(() => {
    if (window.testClip.error) throw new Error('Could not load the camera fixture');
    return window.testClip.readyState >= 2;
  });
  await phone.evaluate(camera, false);
  await phone.locator('#open').click();
  await phone.waitForFunction(() => document.querySelector('#live').readyState >= 2);
  await phone.locator('#record').click();
  await phone.locator('#walkRow').waitFor();
  assert.ok(await phone.locator('#markRow').isHidden());
  await phone.evaluate(() => window.testClip.play());
  await desktop.locator('.hs-pair-status').filter({ hasText: 'Recording...' }).waitFor();
  await desktop.getByText(/^Clear views · [1-9]/).waitFor();
  await phone.locator('#steps i.passed').first().waitFor({ state: 'attached' });
  await phone.waitForFunction(() => window.testClip.ended, undefined, { timeout: 60000 });
  const count = await phone.locator('#counter').innerText();
  const steps = await phone.locator('#steps i.passed').count();
  console.log('Live guide', count, 'steps advanced', steps);
  await phone.locator('#stop').click();
  await phone.evaluate(() => URL.revokeObjectURL(window.testClip.src));
}

// Let a camera request resolve after the file picker, then interrupt reading
// the second block. Everything after each failure runs on the actual page
// and data channel, including the user's single retry.
async function selectWhileOpening(phone) {
  await phone.evaluate(() => {
    window.streams = [];
    Object.defineProperty(window, 'DeviceOrientationEvent', {
      value: { requestPermission: async () => 'denied' },
    });
    Object.defineProperty(MediaDevices.prototype, 'getUserMedia', {
      value: () =>
        new Promise((resolve) => {
          window.grantCamera = () => {
            const stream = document.createElement('canvas').captureStream(1);
            window.streams.push(stream);
            resolve(stream);
          };
        }),
    });
  });
  await phone.locator('#open').click();
  await phone.waitForFunction(() => !!window.grantCamera);
  await phone.locator('#pick').setInputFiles(fixture);
  await phone.locator('#review').waitFor();
  await phone.evaluate(() => window.grantCamera());
  await phone.waitForFunction(() => window.streams[0].getVideoTracks()[0].readyState === 'ended');
  assert.ok(await phone.locator('#review').isVisible());
}

async function interruptFileRead(phone) {
  await phone.locator('#pick').evaluate((input) => {
    const file = input.files[0];
    const slice = file.slice.bind(file);
    file.slice = (start, end) => {
      if (start > 0) {
        delete file.slice;
        throw new Error('Synthetic interruption after the first block');
      }
      return slice(start, end);
    };
  });
  await phone.locator('#send').click();
  await phone.locator('#status').filter({ hasText: 'Could not reach the widget' }).waitFor();
  assert.ok(await phone.locator('#send').isEnabled());
  assert.match(await phone.locator('#download').getAttribute('href'), /^blob:/);
}

async function record(phone, checkPermissions, concave, outlineOnly) {
  const lens = outlineOnly ? 1.35 : 1.5;
  if (outlineOnly) {
    await phone.locator('#lens').fill(String(lens));
    assert.ok(await phone.locator('#record').isHidden());
  }
  await phone.evaluate(camera, checkPermissions);
  if (checkPermissions) {
    await phone.locator('#open').click();
    await phone.locator('#status').filter({ hasText: 'Camera unavailable' }).waitFor();
    assert.equal(await phone.evaluate(() => window.streams.length), 0);
    await phone.locator('#open').click();
    await phone.locator('#quality').filter({ hasText: 'Too dark' }).waitFor();
    await phone.evaluate(() => window.aim(0));
    await phone.locator('#record').click();
    await phone.locator('#walkRow').waitFor();
    assert.ok(await phone.locator('#markRow').isHidden());
    await phone.locator('#countdown').filter({ hasText: '0:01' }).waitFor();
    await phone.evaluate(() => {
      const review = document.querySelector('#review');
      const observer = new window.MutationObserver(() => {
        if (review.hidden) return;
        window.retakeTop = document.querySelector('#again').getBoundingClientRect().top;
        observer.disconnect();
      });
      observer.observe(review, { attributes: true });
    });
    await phone.locator('#stop').click();
    await phone.locator('#review').waitFor();
    await phone.locator('#info').filter({ hasText: 'Choose a clip between' }).waitFor();
    assert.ok(await phone.locator('#send').isHidden());
    assert.match(await phone.locator('#download').getAttribute('href'), /^blob:/);
    await phone.waitForFunction(() => window.streams[0].getVideoTracks()[0].readyState === 'ended');
    await phone.waitForFunction(() => document.querySelector('#clip').readyState >= 1);
    const shift = await phone.evaluate(() =>
      Math.abs(document.querySelector('#again').getBoundingClientRect().top - window.retakeTop)
    );
    assert.ok(shift < 1, 'Retake moved ' + shift + 'px when video metadata arrived');
    await phone.locator('#again').click();
    await phone.locator('#intro').waitFor();
    assert.equal(await phone.locator('#download').getAttribute('href'), null);
    await phone.evaluate(() => {
      window.allowMotion = true;
    });
  }
  await phone.locator('#open').click();
  if (!checkPermissions) await phone.locator('#quality').filter({ hasText: 'Too dark' }).waitFor();
  else await phone.waitForFunction(() => document.querySelector('#live').readyState >= 2);
  await phone.evaluate(() => window.aim(0));
  await phone.locator(outlineOnly ? '#outline' : '#record').click();
  // On the fourth corner, joining back to the start would cross a wall.
  // The user still has two more corners to mark in the L-shaped room.
  const poses = concave
    ? [
        [4, -1],
        [4, 1],
        [1.5, 1],
        [1.5, 3],
        [-1, 3],
        [-1, -1],
      ].map(([x, z]) => [
        (360 + (Math.atan2(-x, z) * 180) / Math.PI) % 360,
        (Math.atan2(Math.hypot(x, z), lens) * 180) / Math.PI,
      ])
    : [0, 90, 180, 270].map((alpha) => [alpha, 55]);
  for (const [index, pose] of poses.entries()) {
    await phone.evaluate(([alpha, beta]) => window.aim(alpha, beta), pose);
    // The guide samples every 200 ms and rejects a moving phone for 220 ms.
    await phone.waitForTimeout(480);
    await phone.locator('#mark').click();
    assert.ok((await phone.locator('#counter').innerText()).endsWith(String(index + 1)));
    assert.doesNotMatch(await phone.locator('#prompt').innerText(), /Invalid outline/);
  }
  if (outlineOnly) {
    await phone.locator('#walk').filter({ hasText: 'Review outline' }).click();
    await phone.locator('#review').waitFor();
    assert.ok(await phone.locator('#clip').isHidden());
    assert.equal(await phone.locator('#download').getAttribute('href'), null);
    assert.equal(await phone.locator('#send').innerText(), 'Send outline');
    assert.match(await phone.locator('#saveShape').getAttribute('href'), /^blob:/);
    return;
  }
  await phone.locator('#walk').filter({ hasText: 'Start walk' }).click();
  await phone.locator('#sweep').waitFor({ state: 'visible' });
  // Walk without further sensor events to exercise the camera-only fallback.
  await phone.locator('#sweep').waitFor({ state: 'hidden' });
  await phone.locator('#stop').click();
}

async function check(browser, mobile, file, bundle, device, mode) {
  const unmarked = mode === 'file' || mode === 'walk';
  const outlineOnly = mode.startsWith('outline');
  const concave = outlineOnly || (mode === 'capture' && process.argv.includes('--l-shaped'));
  const desktop = await browser.newPage();
  const phone = await mobile.newPage(devices[device]);
  const errors = [],
    frames = [],
    requests = [];
  for (const page of [phone, desktop]) {
    page.setDefaultTimeout(25000);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('websocket', (socket) => {
      socket.on('framesent', ({ payload }) => frames.push(payload.length));
    });
  }
  phone.on('request', (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol))
      requests.push(
        request.method() === 'GET' &&
          url.origin === origin &&
          !url.search &&
          assets.has(url.pathname)
      );
  });
  try {
    console.log(device, mode, 'starting');
    const url = await scanCode(desktop, file, bundle);
    if (outlineOnly)
      await phone.addInitScript(() =>
        Object.defineProperty(window, 'MediaRecorder', { value: undefined })
      );
    await phone.goto(url);
    await phone.locator('#intro').waitFor();
    assert.ok(
      await phone.evaluate(() => window.isSecureContext && !location.hash && !sessionStorage.length)
    );
    if (mode === 'file' && retry) await selectWhileOpening(phone);
    else if (mode === 'file') await phone.locator('#pick').setInputFiles(fixture);
    else if (mode === 'walk') await walk(phone, desktop);
    else await record(phone, mode === 'disconnect', concave, outlineOnly);
    await phone.locator('#review').waitFor();
    if (mode !== 'file') {
      assert.ok(
        await phone.evaluate(() =>
          window.streams.every((s) => s.getTracks().every((track) => track.readyState === 'ended'))
        )
      );
    }
    await desktop.locator('.hs-pair-status').filter({ hasText: 'Reviewing on phone' }).waitFor();
    assert.equal(await phone.locator('#send').isEnabled(), true);
    assert.equal(await desktop.locator('.hs-qr').count(), 1);
    if (mode === 'disconnect') {
      await desktop.getByRole('button', { name: 'Back', exact: true }).click();
      await phone
        .locator('#status')
        .filter({ hasText: 'Direct transfer is unavailable' })
        .waitFor();
      assert.ok(await phone.locator('#send').isHidden());
      const [download] = await Promise.all([
        phone.waitForEvent('download'),
        phone.locator('#download').click(),
      ]);
      assert.match(download.suggestedFilename(), /^3D-Home\.(mp4|webm)$/);
      assert.ok(fs.statSync(await download.path()).size > 100);
      await download.delete();
    } else {
      if (mode === 'outline-file') {
        await desktop.getByRole('button', { name: 'Back', exact: true }).click();
        await phone.locator('#status').filter({ hasText: 'Download the outline' }).waitFor();
        assert.ok(await phone.locator('#send').isHidden());
        const [download] = await Promise.all([
          phone.waitForEvent('download'),
          phone.locator('#saveShape').click(),
        ]);
        assert.equal(download.suggestedFilename(), '3D-Home-outline.json');
        const buffer = fs.readFileSync(await download.path());
        const outline = JSON.parse(buffer);
        assert.equal(outline.lens, 1.35);
        assert.equal(outline.marks.length, 6);
        await desktop.locator('input[accept*="json"]').setInputFiles({
          name: download.suggestedFilename(),
          mimeType: 'application/json',
          buffer,
        });
        await download.delete();
      } else {
        if (mode === 'file' && retry) await interruptFileRead(phone);
        await phone.locator('#send').click();
        await phone.locator('#done').waitFor();
      }
      const expected = unmarked ? 'Matched' : 'Projected from the floor corners';
      const success = desktop.getByText(expected).first();
      const failure = desktop.locator('#home-scan .hs-warning:not(:empty)');
      await success
        .or(failure)
        .first()
        .waitFor({ timeout: unmarked ? 150000 : 6000 });
      assert.ok(await success.isVisible(), 'Desktop could not process the recording');
      assert.equal(await desktop.evaluate(() => !!window.matcherCalled), unmarked);
      if (unmarked) {
        const summary = await desktop.getByText(expected).first().innerText();
        const match = /Matched (\d+) of (\d+) frames/.exec(summary);
        assert.ok(match && Number(match[1]) >= 0.9 * Number(match[2]), 'Too few matched frames');
        console.log(device, summary);
      }
      await desktop.getByRole('button', { name: 'Use outline' }).click();
      await desktop.getByRole('button', { name: 'Save room' }).click();
      const area = await desktop.locator('.hs-summary .hs-area').innerText();
      const expectedArea = unmarked ? 20 : concave ? 15 : 9.2;
      assert.ok(Math.abs(parseFloat(area) - expectedArea) < 0.5, 'Unexpected room area ' + area);
      const [model] = await Promise.all([
        desktop.waitForEvent('download'),
        desktop.getByRole('button', { name: 'Export OBJ' }).click(),
      ]);
      const geometry = fs.readFileSync(await model.path(), 'utf8');
      assert.equal(geometry.match(/^v /gm)?.length, concave ? 12 : 8);
      assert.equal(geometry.match(/^f /gm)?.length, concave ? 10 : 5);
      await model.delete();
      console.log(device, 'room saved and exported', area);
    }
    assert.equal(frames.length, 2, 'Only an encrypted offer and answer may be sent via WebSocket');
    assert.ok(frames.every((length) => length >= 32 && length <= 16384));
    assert.ok(requests.length && requests.every(Boolean), 'Unexpected HTTP traffic');
    assert.deepEqual(errors, []);
    console.log(device, mode, 'passed');
  } catch (error) {
    const describe = (page) =>
      page
        .locator('body')
        .innerText({ timeout: 1500 })
        .catch(() => '');
    const state = await Promise.all([describe(desktop), describe(phone)]);
    throw new Error(
      [error.message, ...errors, ...state.map((copy) => copy.slice(0, 260))].join('\n'),
      { cause: error }
    );
  } finally {
    await phone.close();
    await desktop.close();
  }
}

async function main() {
  if (matching)
    assert.ok(engine.available() && fs.existsSync(fixture), 'Set up the matcher and sample first');
  const bundle = await bundleDesktop();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hadw-browser-'));
  const file = path.join(folder, 'widget.html');
  let browser, mobile;
  try {
    fs.writeFileSync(file, '<!doctype html><html><body></body></html>');
    browser = await chromium.launch({ headless: true });
    for (const [driver, device] of [
      [chromium, 'Pixel 7'],
      [webkit, 'iPhone 14 Pro'],
    ]) {
      mobile = await driver.launch({ headless: true });
      for (const mode of modes) await check(browser, mobile, file, bundle, device, mode);
      await mobile.close();
    }
  } finally {
    engine.close();
    await mobile?.close();
    await browser?.close();
    fs.rmSync(folder, { force: true, recursive: true });
  }
}
main().catch((error) => {
  // Playwright navigation errors can contain the private QR fragment.
  console.error(error.message.replace(/#v1\.\S+/g, '#redacted'));
  process.exitCode = 1;
});
