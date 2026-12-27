/* global window */
// Production renderer smoke test. Playwright fulfills the packaged files and
// Home Assistant protocol in memory. No server, Electron window, user profile,
// existing account or real hardware. Only --install downloads the optional
// matching runtime, into a temporary directory removed after this check.
const { chromium } = require('playwright');
const { EventEmitter } = require('node:events');
const os = require('node:os');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const repo = path.resolve(__dirname, '../..');
const { defaultSettings } = require(
  path.join(repo, 'packages/widget-renderer/src/settings-fields.cjs')
);
const archive = process.env.HADW_SCAN_ASAR;
const install = process.argv.includes('--install');
const localMatcher = process.argv.includes('--local-matcher');
const plainInside = process.argv.includes('--plain-inside');
const lShaped = plainInside || process.argv.includes('--l-shaped');
const sample =
  process.env.HADW_SCAN_SAMPLE ||
  path.join(
    repo,
    'out/home-scan',
    plainInside ? 'plain-l-room.mp4' : lShaped ? 'l-room.mp4' : 'test-room.mp4'
  );
const read = (file) =>
  archive
    ? require('@electron/asar').extractFile(archive, file)
    : fs.readFileSync(path.join(repo, file));
const config = {
  ...defaultSettings(),
  homeAssistant: {
    url: 'https://home.invalid',
    token: 'synthetic-credential',
    authMethod: 'token',
  },
  configRevision: 1,
  updates: { anonymousUsagePing: false },
  favoriteEntities: ['light.kitchen'],
  profileSync: { enabled: false },
};
const preload = read('dist-preload/preload.cjs').toString();
const mocks = `
(function(){
 const config=${JSON.stringify(config)};
 const electron={
   contextBridge:{exposeInMainWorld:(key,value)=>window[key]=value},
   ipcRenderer:{on(){},removeListener(){},send(){},invoke:async (channel,...args)=>{
      switch(channel){
       case 'get-desktop-companion-registration':return {registration:null};
       case 'renderer-ready':return {success:true};
       case 'get-config':return structuredClone(config);
       case 'get-locale-bootstrap':return {activeLocale:'en',messages:{}};
       case 'get-locale-packs':return {packs:[]};
       case 'room-engine-ready':return window.engineCall ? window.engineCall(channel) : true;
       case 'room-engine-status':return window.engineCall ? window.engineCall(channel) : {ready:true,supported:true};
       case 'install-room-engine':
       case 'cancel-room-engine-install':
       case 'cancel-room-reconstruction':return window.engineCall(channel);
       case 'reconstruct-room':return window.engineCall(channel,args[0].map(frame=>frame.toBase64()));
       case 'publish-ha-connection-state':window.connected=args[0];break;
       case 'update-config':Object.assign(config,args[0]);return structuredClone(config);
      }
      return null;
   }}, webFrame:{setZoomFactor(){}}
 };
 const require=(key)=>{if(key==='electron')return electron;throw Error('Unexpected module');};
 const process={platform:'darwin'};
 ${preload}
})();`;
const items = [
  [
    'light.kitchen',
    'Kitchen bulb',
    'off',
    {
      supported_features: 8,
      brightness: 150,
      color_mode: 'brightness',
      supported_color_modes: ['brightness'],
    },
  ],
  ['switch.coffee', 'Coffee machine', 'off', { device_class: 'outlet' }],
  [
    'sensor.kitchen',
    'Temperature',
    '20.5',
    { unit_of_measurement: '°C', device_class: 'temperature' },
  ],
  ['binary_sensor.door', 'Front door', 'off', { device_class: 'door' }],
  ['fan.kitchen', 'Fan', 'off', { supported_features: 49, percentage: 0, percentage_step: 25 }],
  [
    'cover.blinds',
    'Blinds',
    'open',
    { device_class: 'blind', current_position: 72, supported_features: 15 },
  ],
  [
    'climate.thermostat',
    'Heating',
    'heat',
    {
      supported_features: 1,
      current_temperature: 20,
      temperature: 21,
      hvac_modes: ['off', 'heat'],
      temperature_unit: '°C',
      min_temp: 7,
      max_temp: 30,
    },
  ],
];
const states = items.map(([entity_id, friendly_name, state, attrs]) => ({
  entity_id,
  state,
  attributes: { friendly_name, ...attrs },
  last_changed: new Date().toISOString(),
  last_updated: new Date().toISOString(),
}));
const fixtures = {
  get_states: states,
  get_services: {
    light: { turn_on: {}, turn_off: {}, toggle: {} },
    switch: { turn_on: {}, turn_off: {}, toggle: {} },
    fan: { turn_on: {}, turn_off: {}, set_percentage: {} },
    cover: { open_cover: {}, close_cover: {}, set_cover_position: {} },
    climate: { set_temperature: {} },
  },
  get_config: { unit_system: { temperature: '°C' }, time_zone: 'UTC' },
  'config/area_registry/list': [{ name: 'Kitchen', area_id: 'kitchen', floor_id: 'main' }],
  'config/floor_registry/list': [{ name: 'Ground', floor_id: 'main', level: 0 }],
  'config/entity_registry/list': states.map(({ entity_id }, i) => ({
    entity_id,
    id: 'reg_' + i,
    device_id: 'd' + i,
  })),
  'config/device_registry/list': states.map((_, i) => ({ id: 'd' + i, area_id: 'kitchen' })),
  'config/label_registry/list': [],
};
const calls = [],
  errors = [];
let feed;
async function connectMatcher(page, directory) {
  // Extract only the fixed, trusted helper files. Node does not read ASAR
  // directly. Exercise the same code and manifest as the packaged widget.
  for (const name of ['engine.cjs', 'installer.cjs', 'reconstruct.py', 'runtime.json'])
    fs.writeFileSync(path.join(directory, name), read('src/home-scan/' + name));
  const { createVideoMatcher } = require(path.join(directory, 'engine.cjs'));
  const engine = createVideoMatcher({
    directory,
    packaged: !localMatcher,
    ...(localMatcher && {
      override: path.join(
        repo,
        'node_modules/.cache/home-scan',
        process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3'
      ),
    }),
  });
  const owner = new EventEmitter();
  if (!localMatcher) assert.ok(engine.status().supported, 'No private runtime for this machine');
  assert.equal(engine.available(), localMatcher, 'Run npm run setup:3d for the local matcher');
  const routes = {
    'room-engine-ready': engine.available,
    'room-engine-status': engine.status,
    'install-room-engine': engine.install,
    'cancel-room-engine-install': engine.cancelInstall,
    'cancel-room-reconstruction': () => engine.cancel(owner),
    'reconstruct-room': (frames) =>
      engine.run(
        owner,
        frames.map((frame) => Buffer.from(frame, 'base64'))
      ),
  };
  await page.exposeFunction('engineCall', (channel, frames) => routes[channel](frames));
  return engine;
}
async function check(page, engine) {
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text().slice(0, 220));
  });
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin !== 'https://widget.invalid') {
      errors.push('unexpected ' + u.origin);
      return route.abort();
    }
    const file = decodeURIComponent(u.pathname.substring(1));
    if (!file || file.includes('..') || file.includes('\\') || file.startsWith('/'))
      return route.abort();
    try {
      const body = read(file);
      return route.fulfill({
        body,
        contentType:
          {
            '.js': 'application/javascript',
            '.json': 'application/json',
            '.html': 'text/html',
            '.css': 'text/css',
            '.woff2': 'font/woff2',
            '.ttf': 'font/ttf',
            '.png': 'image/png',
          }[path.extname(file)] || 'application/octet-stream',
      });
    } catch {
      console.log('requested missing file', file);
      return route.fulfill({ status: 404 });
    }
  });
  await page.routeWebSocket(/.*/, (ws) => {
    assert.equal(new URL(ws.url()).hostname, 'home.invalid');
    const send = (data) => ws.send(JSON.stringify(data));
    ws.onMessage((raw) => {
      const { type, id, ...request } = JSON.parse(raw);
      if (type === 'auth') {
        send({ type: 'auth_ok', ha_version: '2026.12.0' });
        return;
      }
      if (type === 'subscribe_events' && request.event_type === 'state_changed')
        feed = (entity) =>
          send({
            type: 'event',
            id,
            event: {
              event_type: 'state_changed',
              data: { entity_id: entity.entity_id, new_state: entity },
            },
          });
      send({ id, type: 'result', success: true, result: fixtures[type] ?? null });
      if (type === 'call_service') {
        calls.push(request);
        const item = states.find((it) => it.entity_id === request.service_data?.entity_id);
        if (item && !request.service_data?.flash) {
          item.state = item.state === 'on' ? 'off' : 'on';
          feed(item);
        }
      }
    });
  });
  await page.addInitScript({ content: mocks });
  await page.goto('https://widget.invalid/index.html');
  await page.waitForFunction(() => window.connected === 'connected');
  const home = page.locator('#home-scan');
  const btn = (name) => home.getByRole('button', { name, exact: true });
  const update = page.locator('.toast[data-source="update-thanks"]');

  await page.locator('#home-scan-btn').click();
  await home.getByText('1 area · 7 devices · 0 without an area').waitFor();
  if (engine) {
    // Pick the video first, then approve the installation. The desktop should
    // resume the same file automatically without a second picker or any HA call.
    await home.locator('input[type=file][accept*="video"]').setInputFiles(sample);
    await home.getByText('Build room', { exact: true }).waitFor();
    // The renderer rejects unusable videos before offering an installation.
    if (!localMatcher) {
      await btn('Install video matching').waitFor({ timeout: 90000 });
      assert.ok(await update.isHidden(), 'Release notice covers the install button');
      assert.equal(engine.status().received, 0);
      assert.equal(engine.status().installing, false);
      await btn('Install video matching').click();
    }
    const matched = home.getByText(/^Matched \d+ of \d+ frames/);
    const failure = home.getByText(/Could not install|Could not finish|Too few matching/);
    await matched.or(failure).first().waitFor({ timeout: 360000 });
    assert.ok(await matched.isVisible(), await home.innerText());
    if (!localMatcher) assert.equal(engine.status().received, engine.status().bytes);
    assert.ok(engine.available());
    console.log(
      localMatcher
        ? 'Local video import passed.'
        : 'Fresh install and automatic video import passed.',
      await matched.innerText()
    );
    if (process.env.HADW_SCAN_SHOTS)
      await page.screenshot({
        path: path.join(
          process.env.HADW_SCAN_SHOTS,
          plainInside ? 'plain-warning.png' : lShaped ? 'l-fit.png' : 'rect-fit.png'
        ),
      });
    if (plainInside && (await home.locator('[data-corner]').count()) !== 6) {
      assert.ok(await btn('Use outline').isDisabled(), 'Missing corner silently accepted');
      assert.ok((await home.locator('[data-gap]').count()) >= 2);
      const check = home.getByLabel('I checked these walls');
      // Use the first unsupported corner of this fixture. Reconstruct its
      // known 2.5 × 2 m recess and retain the original evidence while tracing.
      await btn('Free trace').click();
      const x = home.getByLabel('Next X (m)', { exact: true });
      const z = home.getByLabel('Next Z (m)', { exact: true });
      for (const [u, v] of [
        [2.5, 0],
        [5, 0],
        [5, 4],
        [0, 4],
        [0, 2],
        [2.5, 2],
      ]) {
        await x.fill(String(u));
        await z.fill(String(v));
        await z.press('Enter');
      }
      await btn('Finish trace').click();
      await home.getByText('Original wall coverage', { exact: true }).waitFor();
      assert.equal(await home.locator('[data-corner]').count(), 6);
      assert.ok((await home.locator('[data-gap]').count()) >= 2);
      assert.ok(await btn('Use outline').isDisabled());
      await check.check();
      assert.ok(await btn('Use outline').isEnabled());
      assert.deepEqual(errors, []);
      if (process.env.HADW_SCAN_SHOTS)
        await page.screenshot({
          path: path.join(process.env.HADW_SCAN_SHOTS, 'plain-corrected.png'),
        });
      console.log(
        'Unsupported spans remained visible through correction and required confirmation.'
      );
    }
    assert.ok(await btn('Use outline').isEnabled(), await home.innerText());
    await btn('Use outline').click();
  } else await btn('Draw room').click();
  await btn('Save room').click();
  if (engine) {
    const area = await home.locator('.hs-summary .hs-area').innerText();
    assert.ok(
      Math.abs(parseFloat(area) - (lShaped ? 15 : 20)) < 0.5,
      'Unexpected room area ' + area
    );
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      btn('Export OBJ').click(),
    ]);
    const obj = fs.readFileSync(await download.path(), 'utf8');
    const vertices = [...obj.matchAll(/^v (.+)$/gm)].map(([, v]) => v.split(' ').map(Number));
    const faces = [...obj.matchAll(/^f (.+)$/gm)].map(([, f]) => f.split(' ').map(Number));
    const corners = lShaped ? 6 : 4;
    assert.equal(vertices.length, 2 * corners);
    const floors = faces.slice(0, -corners);
    assert.equal(floors.length, lShaped ? corners - 2 : 1);
    // Use the exported face indices, including the inside corner, to check
    // winding and area independently of the renderer's summary.
    let exported = 0;
    for (const face of floors) {
      const floor = face.map((index) => vertices[index - 1]);
      assert.equal(floor.length, lShaped ? 3 : corners);
      const size = floor.reduce((sum, [x, y, z], i) => {
        assert.equal(y, 0);
        const [nextX, , nextZ] = floor[(i + 1) % floor.length];
        return sum + (z * nextX - x * nextZ) / 2;
      }, 0);
      assert.ok(size > 0, 'Floor face is degenerate or inverted');
      exported += size;
    }
    assert.ok(Math.abs(exported - parseFloat(area)) < 0.06, 'OBJ floor disagrees with the widget');
    await download.delete();
    console.log('Reconstructed sample room', area, 'OBJ area', exported.toFixed(3));
  }
  await btn('Place devices').click();
  await btn('Place automatically').click();
  await btn('Save layout').click();
  assert.equal(await home.locator('[data-device]').count(), 7);
  assert.equal(calls.length, 0);
  const marker = (id) => home.locator('[data-device="' + id + '"] > g');

  for (const id of [
    'light.kitchen',
    'fan.kitchen',
    'climate.thermostat',
    'cover.blinds',
    'sensor.kitchen',
  ]) {
    await marker(id).click();
    const popup = page.locator('.modal[data-dialog-entity-id="' + id + '"]:visible');
    await popup.waitFor();

    await page.keyboard.press('Escape');
    await popup.waitFor({ state: 'hidden' });
    await home.waitFor({ state: 'visible' });
  }
  assert.equal(calls.length, 0);
  await btn('Turn on · Kitchen bulb').click();
  await btn('Turn off · Kitchen bulb').waitFor();
  await btn('Turn on · Coffee machine').click();
  await btn('Turn off · Coffee machine').waitFor();
  await btn('Place devices').click();
  await home.locator('.hs-device-choice').filter({ hasText: 'Kitchen bulb' }).click();
  await home.getByText('Test device', { exact: true }).click();
  await btn('Flash light').click();
  assert.equal(calls.length, 2);
  await page.locator('#confirm-ok-btn').click();
  await page.getByText('Flash requested', { exact: true }).waitFor();
  assert.equal(calls.length, 3);
  assert.deepEqual(calls, [
    { domain: 'light', service: 'turn_on', service_data: { entity_id: 'light.kitchen' } },
    { domain: 'switch', service: 'turn_on', service_data: { entity_id: 'switch.coffee' } },
    {
      domain: 'light',
      service: 'turn_on',
      service_data: { entity_id: 'light.kitchen', flash: 'short' },
    },
  ]);
  await btn('Discard layout changes').click();
  feed({ ...states[3], state: 'on' });
  await home.locator('.hs-glance').getByText('1 open').waitFor();
  // Release builds show a persistent notice shortly after startup. Closing
  // 3D Home must bring it back without hiding the flash confirmation above.
  if (await update.count()) {
    assert.ok(await update.isHidden());
    await btn('Close').click();
    await update.waitFor({ state: 'visible' });
    console.log('Release notice stayed clear of the editor and returned on close.');
  }
  assert.deepEqual(errors, []);
  console.log('Live widget and WebSocket path passed with a simulated server.');
}
async function main() {
  if (install || localMatcher)
    assert.ok(fs.existsSync(sample), 'Generate the test video before matching');
  const browser = await chromium.launch({ headless: true });
  let directory, engine;
  try {
    const page = await browser.newPage({
      viewport: { width: 465, height: 748 },
      reducedMotion: 'reduce',
    });
    if (install || localMatcher) {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-match-'));
      engine = await connectMatcher(page, directory);
    }
    await check(page, engine);
  } finally {
    engine?.close();
    await browser.close();
    if (directory) fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch((error) => {
  console.error(error, errors);
  process.exitCode = 1;
});
