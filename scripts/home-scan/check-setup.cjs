/* global window, document */
// Headless only. Real widget state, session change feed, dialogs and styles,
// backed by the disconnected demo. No Electron, user profile or network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { build } = require('vite');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const url = (name) => pathToFileURL(path.join(root, name)).href;

const entry = `
import {openHome} from '/src/home-scan/desktop.js';
import {installClimateDemo} from '/development/dev-climate-demo.js';
import {createHaSession} from '/src/ha-session.js';
import state from '/src/state.js';
import {setLocaleBootstrap} from '/src/i18n.js';
const websocket={on(){},callService(){throw new Error('Network call');}};
const session=createHaSession({transport:websocket});
state.setConfig({homeAssistant:{url:'https://home.invalid'},developmentDemo:{homeScan:true}});
const demo=installClimateDemo({state,websocket,onEntityUpdated:session.receiveEntityState});
const calls=[];
let connection='demo';
function setConnection(value){connection=value;window.dispatchEvent(new Event('ha-connection-change'));}
function open(){
  openHome({
    session,api:{
      roomEngineReady:async()=>true,
      roomEngineStatus:async()=>({ready:true,supported:true}),
    },connection:()=>connection,simulate:demo.simulate,retry:()=>setConnection('demo'),
    openControls:entity=>calls.push(['open',entity.entity_id]),
    openTimeline:id=>calls.push(['timeline',id]),
    runLight:entity=>{
      calls.push(['toggle',entity.entity_id]);
      return websocket.callService(entity.entity_id.split('.')[0],'toggle',{entity_id:entity.entity_id});
    },
    flashLight:entity=>{
      calls.push(['flash',entity.entity_id]);
      return websocket.callService('light','turn_on',{entity_id:entity.entity_id,flash:'short'});
    }
  });
}
export {open,calls,session,state,setConnection,setLocaleBootstrap};
`;
async function setupBundle() {
  const result = await build({
    configFile: false,
    root,
    logLevel: 'error',
    plugins: [
      {
        name: 'setup-test',
        resolveId(id) {
          if (id.endsWith('virtual-setup.js')) return '\0setup';
        },
        load(id) {
          if (id === '\0setup') return entry;
        },
      },
    ],
    build: {
      write: false,
      lib: { entry: path.join(root, 'virtual-setup.js'), name: 'testHome', formats: ['iife'] },
    },
  });
  return (Array.isArray(result) ? result[0].output : result.output).find((item) => item.isEntry)
    .code;
}

async function check(page, html, bundle) {
  const errors = [];
  page.setDefaultTimeout(5500);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route(/^https?:/, (route) => {
    errors.push('Unexpected network request');
    return route.abort();
  });
  await page.goto(pathToFileURL(html).href);
  await page.addScriptTag({ content: bundle });
  const home = page.locator('#home-scan');
  const button = (name) => home.getByRole('button', { name, exact: true });
  const click = async (name) => button(name).click();
  const field = (name) => home.getByLabel(name, { exact: true });
  const saved = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('3d-home:https://home.invalid')));
  const represented = async () =>
    home
      .locator('[data-device],[data-cluster]')
      .evaluateAll(
        (nodes) =>
          [
            ...new Set(
              nodes.flatMap((n) =>
                n.dataset.cluster ? n.dataset.cluster.split(' ') : [n.dataset.device]
              )
            ),
          ].length
      );
  const calls = () => page.evaluate(() => window.testHome.calls);
  const screen = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    const overflow = await home
      .locator('.hs-content,.modal-footer,.modal-body,.hs-button,.hs-row,.hs-field')
      .evaluateAll((nodes) =>
        nodes.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className)
      );
    assert.deepEqual(overflow, [], name + ' overflows');
    if (process.env.HADW_SCAN_SHOTS)
      await page.screenshot({
        path: path.join(process.env.HADW_SCAN_SHOTS, name + '.png'),
        animations: 'disabled',
      });
  };
  const open = () => page.evaluate(() => window.testHome.open());
  const close = async () => {
    await home.locator('.close-btn').click();
    await home.waitFor({ state: 'detached' });
  };
  const row = (name) => home.locator('.hs-entry').filter({ hasText: name });
  const choose = (name) =>
    home.locator('.hs-device-choice').filter({ hasText: name }).first().click();
  try {
    await require('./check-density.cjs')({
      page,
      home,
      open,
      close,
      click,
      field,
      button,
      saved,
      screen,
      calls,
    });
    // Discard the synthetic registries and restore the disconnected demo.
    await page.reload();
    await page.addScriptTag({ content: bundle });
    await require('./check-editor.cjs')({
      page,
      home,
      open,
      close,
      click,
      field,
      button,
      saved,
      screen,
      bundle,
    });
    await open();
    await button('Draw room').waitFor();
    await screen('entry');
    assert.equal(await saved(), null);
    await click('Room checklist');
    await row('Kitchen').getByText('Skip', { exact: true }).click();
    assert.deepEqual((await saved()).skipped, ['demo_kitchen']);
    await screen('checklist');
    await row('Demo room').getByText('Start', { exact: true }).click();
    await close();
    await open();
    assert.equal(await field('Home Assistant area').inputValue(), 'demo_room');
    await click('Draw room');
    await screen('draw');
    await click('Save room');
    assert.equal((await saved()).rooms[0].floorId, 'ha:ground');
    await screen('room');
    await click('Place devices');
    await click('Place automatically');
    await choose('Demo lamp');
    await screen('placement');
    assert.equal(await field('Mount').inputValue(), 'ceiling');
    const marker = home.locator('[data-device="light.demo_room_lamp"] > g');
    const start = await marker.boundingBox();
    const plan = await home.locator('.hs-scene').boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(plan.x + plan.width * 0.56, plan.y + plan.height * 0.65, { steps: 7 });
    // A normal state update should neither freeze the readings nor cancel
    // the drag. The new temperature and the preview should both be visible.
    await page.evaluate(() => {
      const { state, setConnection } = window.testHome;
      const sensor = state.STATES['sensor.demo_room_temperature'];
      state.setEntityState({ ...sensor, state: '21.8' });
      setConnection('demo');
    });
    assert.match(
      await home.locator('[data-device="sensor.demo_room_temperature"]').getAttribute('aria-label'),
      /21\.8/
    );
    await page.mouse.up();
    const after = await marker.boundingBox();
    assert.ok(Math.abs(start.x - after.x) + Math.abs(start.y - after.y) > 10, 'drag a light');
    await click('Mark verified');
    assert.equal(await button('Toggle').count(), 0);
    await home.getByText('Test device', { exact: true }).click();
    await screen('live-test');
    await click('Flash light');
    await page.locator('#confirm-cancel-btn').click();
    assert.deepEqual(await calls(), []);
    await click('Flash light');
    await page.locator('#confirm-ok-btn').click();
    await page.waitForFunction(() => window.testHome.calls.length === 1);
    assert.deepEqual(await calls(), [['flash', 'light.demo_room_lamp']]);
    await choose('Blinds');
    await field('Link to window').selectOption('binary_sensor.demo_window');
    await choose('Motion');
    await field('Direction (°)').fill('135');
    await field('Direction (°)').press('Tab');
    await click('Add device');
    assert.equal(await home.locator('.hs-device-choice').count(), 1);
    await screen('picker');
    await choose('Outlet');
    await click('Save layout');
    const pins = (await saved()).rooms[0].pins;
    assert.equal(pins.length, 7);
    assert.equal(pins.find((p) => p.id === 'light.demo_room_lamp').verified, true);
    assert.equal(pins.find((p) => p.id === 'binary_sensor.demo_motion').angle, 135);
    assert.equal(
      pins.find((p) => p.id === 'cover.demo_blinds').windowId,
      'binary_sensor.demo_window'
    );
    // A registry refresh during a drag may put a second lamp under the
    // original entity ID. Never apply the pending move to that second lamp.
    await click('Place devices');
    await choose('Demo lamp');
    const held = await marker.boundingBox();
    await page.mouse.move(held.x + held.width / 2, held.y + held.height / 2);
    await page.mouse.down();
    await page.mouse.move(held.x - 36, held.y - 22, { steps: 4 });
    const beforeRename = await page.evaluate(() => {
      const { state, setConnection } = window.testHome;
      const states = state.STATES;
      const registry = state.ENTITY_REGISTRY;
      const original = 'light.demo_room_lamp';
      const renamed = 'light.moved_lamp';
      state.setStates({
        ...states,
        [renamed]: { ...states[original], entity_id: renamed },
        [original]: { ...states[original], attributes: { friendly_name: 'Second lamp' } },
      });
      state.setEntityRegistry([
        ...registry.map((r) => (r.entity_id === original ? { ...r, entity_id: renamed } : r)),
        { id: 'second_lamp', entity_id: original, area_id: 'demo_room' },
      ]);
      setConnection('demo');
      return { states, registry };
    });
    await page.mouse.up();
    assert.equal(await marker.count(), 0, 'A held marker must not move a new lamp');
    assert.equal(await home.locator('[data-device="light.moved_lamp"]').count(), 1);
    assert.equal(await represented(), 7);
    assert.equal((await calls()).length, 1);
    await page.evaluate(({ states, registry }) => {
      const { state, setConnection } = window.testHome;
      state.setStates(states);
      state.setEntityRegistry(registry);
      setConnection('demo');
    }, beforeRename);
    await click('Discard layout changes');
    assert.deepEqual((await saved()).rooms[0].pins, pins);
    await click('Simulate activity');
    await home
      .locator('.hs-glance')
      .getByText(/2 open/)
      .waitFor();
    await home.getByRole('button', { name: /Turn on.*Demo lamp/ }).click();
    await home.getByRole('button', { name: /Turn off.*Demo lamp/ }).waitFor();
    await marker.click();
    assert.deepEqual((await calls()).slice(1), [
      ['toggle', 'light.demo_room_lamp'],
      ['open', 'light.demo_room_lamp'],
    ]);
    await screen('live');
    await page.evaluate(() => window.testHome.setConnection('disconnected'));
    assert.ok(await home.locator('.hs-device').first().isDisabled());
    await close();
    const previous = await page.evaluate(() => {
      const { state } = window.testHome;
      const snapshot = structuredClone({
        states: state.STATES,
        registry: state.ENTITY_REGISTRY,
        areas: state.AREAS,
        floors: state.FLOORS,
      });
      state.setStates({});
      state.setEntityRegistry([]);
      state.setAreas({});
      state.setFloors({});
      return snapshot;
    });
    await open();
    assert.equal(await represented(), 7);
    assert.equal(await home.locator('.hs-device').count(), 0);
    assert.equal(await home.locator('.hs-glance').innerText(), '');
    await screen('offline');
    await marker.click();
    assert.equal(await button('Flash light').count(), 0);
    assert.equal(await button('Toggle').count(), 0);
    await field('Mount').selectOption('wall');
    await click('Undo');
    await click('Save layout');
    assert.deepEqual((await saved()).rooms[0].pins, pins);
    assert.equal((await calls()).length, 3);
    await page.evaluate(({ states, registry, areas, floors }) => {
      const { state } = window.testHome;
      state.setStates(states);
      state.setEntityRegistry(registry);
      state.setAreas(areas);
      state.setFloors(floors);
    }, previous);
    await click('Retry');
    assert.ok(await home.locator('.hs-device').first().isEnabled());
    await click('Room checklist');
    await row('Office').getByText('Start', { exact: true }).click();
    await click('Draw room');
    await click('Save room');
    assert.equal(await field('Floor').inputValue(), 'ha:upstairs');
    await field('Floor').selectOption('ha:ground');
    assert.equal(await represented(), 7);
    await click('Room checklist');
    await row('Kitchen').getByText('Undo', { exact: true }).click();
    await row('Kitchen').getByText('Start', { exact: true }).click();
    await click('Draw room');
    await click('Save room');
    await click('Demo room');
    await screen('floor');
    await click('Focus room');
    assert.equal(await home.locator('[data-room]').count(), 1);
    await click('Edit room');
    await click('Rescan room');
    await click('Back');
    await click('Cancel');
    assert.deepEqual((await saved()).rooms[0].pins, pins);
    await click('Manage home');
    const [backup] = await Promise.all([page.waitForEvent('download'), click('Back up home')]);
    const text = fs.readFileSync(await backup.path(), 'utf8');
    assert.deepEqual(JSON.parse(text), await saved());
    assert.ok(!text.includes('home.invalid'));
    const restore = async (model) => {
      await home.locator('input[type=file]').setInputFiles({
        name: 'home.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(model)),
      });
      await page.locator('#confirm-ok-btn').click();
    };
    const recovery = () =>
      page.evaluate(() => JSON.parse(localStorage.getItem('3d-restore:https://home.invalid')));
    const before = JSON.parse(text);
    const changed = JSON.parse(text);
    changed.rooms[0].name = 'Test room';
    await restore(changed);
    await click('Manage home');
    const previousCopy = home.getByText(/Before the last restore/);
    await previousCopy.waitFor();
    assert.deepEqual(await saved(), changed);
    assert.deepEqual(await recovery(), before);
    await screen('backups');
    // Fill only this temporary browser context, leaving less than 4 KiB.
    // Staging the undo copy fits, but a larger imported home must fail.
    await page.evaluate(() => {
      let size = 0;
      for (let step = 2 ** 23; step >= 4096; step /= 2) {
        try {
          localStorage.setItem('test-padding', 'x'.repeat(size + step));
          size += step;
        } catch (error) {
          if (error.name !== 'QuotaExceededError') throw error;
        }
      }
    });
    await restore({
      ...changed,
      skipped: Array.from({ length: 1024 }, (_, i) => 'test-area-' + i),
    });
    await page.getByText('Could not save this room on this computer.').waitFor();
    assert.deepEqual(await saved(), changed);
    assert.deepEqual(await recovery(), before);
    await page.evaluate(() => localStorage.removeItem('test-padding'));
    await previousCopy.click();
    await page.locator('#confirm-ok-btn').click();
    await button('Manage home').waitFor();
    assert.deepEqual(await saved(), before);
    assert.deepEqual(await recovery(), changed);
    await close();
    await page.evaluate(() => localStorage.setItem('3d-home:https://home.invalid', 'truncated'));
    await open();
    await home.getByText(/This home could not be read/).waitFor();
    await click('Manage home');
    await restore(before);
    await button('Manage home').waitFor();
    assert.deepEqual(await saved(), before);
    assert.deepEqual(await recovery(), changed);
    console.log('Storage quota failure, undo and recovery from a damaged layout passed');
    await backup.delete();
    await close();
    await page.setViewportSize({ width: 332, height: 578 });
    await open();
    await screen('narrow');
    await click('Place devices');
    await screen('narrow-edit');
    await click('Discard layout changes');
    await close();
    const snapshot = await saved();
    for (const locale of ['de', 'ar', 'es', 'fr', 'hi', 'zh']) {
      const { messages } = JSON.parse(
        fs.readFileSync(path.join(root, 'locale-packs', locale + '.json'), 'utf8')
      );
      await page.evaluate(
        ({ locale, messages }) => {
          document.body.classList.toggle('theme-light', ['de', 'es', 'hi'].includes(locale));
          window.testHome.setLocaleBootstrap({ activeLocale: locale, messages });
        },
        { locale, messages }
      );
      await open();
      await screen('home-' + locale);
      await click(messages['Place devices']);
      await screen('edit-' + locale);
      await click(messages['Discard layout changes']);
      await click(messages['Manage home']);
      await screen('manage-' + locale);
      await click(messages.Back);
      await click(messages['Room checklist']);
      await screen('rooms-' + locale);
      await close();
      assert.deepEqual(await saved(), snapshot);
    }
    assert.deepEqual(errors, []);
    console.log(
      'Headless setup, placement, verification, activity, floors, recovery and six narrow localized layouts passed'
    );
  } catch (error) {
    console.error(errors, await home.innerText({ timeout: 500 }).catch(() => ''));
    throw error;
  }
}

async function main() {
  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const confirm = source.slice(
    source.lastIndexOf('<div', source.indexOf('id="confirm-modal"')),
    source.indexOf('<!-- Support / Donation Modal -->')
  );
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'hadw-setup-'));
  let browser;
  try {
    const html = path.join(folder, 'setup.html');
    fs.writeFileSync(
      html,
      '<!doctype html><html lang="en"><link rel="stylesheet" href="' +
        url('styles.css') +
        '"><link rel="stylesheet" href="' +
        url('src/home-scan/desktop.css') +
        '"><body>' +
        confirm +
        '<div id="toast-container" class="toast-container"></div></body></html>'
    );
    const bundle = await setupBundle();
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({
      viewport: { width: 462, height: 774 },
      reducedMotion: 'reduce',
    });
    await check(page, html, bundle);
  } finally {
    await browser?.close();
    fs.rmSync(folder, { force: true, recursive: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
