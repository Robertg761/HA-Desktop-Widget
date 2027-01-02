const test = require('node:test');
const assert = require('node:assert/strict');
const { launch, waitFor } = require('./driver.cjs');
const {
  startMockHomeAssistant,
} = require('../../scripts/visual-snapshots/mock-home-assistant.cjs');
const {
  TOKEN,
  buildStates,
  buildServices,
  buildConfig,
} = require('../../scripts/visual-snapshots/fixture.cjs');

test('connected widget', async (t) => {
  const states = buildStates();
  const server = await startMockHomeAssistant({ token: TOKEN, states, services: buildServices() });
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const calls = [];
  server.on('serviceCall', (call) => {
    if (call.domain === 'light') calls.push(call);
  });
  const app = await launch(t, buildConfig('http://127.0.0.1:' + server.address().port));
  const page = app.main;
  const id = 'light.desk_lamp';
  const tile = '#quick-controls .control-item[data-entity-id="light.desk_lamp"]';
  const lamp = states.find((entity) => entity.entity_id === id);
  function update(state) {
    const now = new Date().toISOString();
    server.changeStates({ add: [{ ...lamp, state, last_changed: now, last_updated: now }] });
  }
  async function expectCall(service, state) {
    const call = await waitFor('light.' + service, () => calls.shift());
    assert.equal(call.service, service);
    assert.deepEqual([call.service_data?.entity_id ?? call.target?.entity_id].flat(), [id]);
    update(state);
    const active = state === 'on' ? '[data-active="true"]' : ':not([data-active])';
    await page.wait(`document.querySelector('${tile}${active}')`);
  }
  await page.wait(`document.querySelector('${tile}[data-active="true"]')`, 45000);

  // A clicked tile can update optimistically. Only the server changes the shelf LEDs.
  const shelf = states.find((entity) => entity.entity_id === 'light.shelf_leds');
  const shelfTile = '#quick-controls .control-item[data-entity-id="light.shelf_leds"]';
  await page.wait(`document.querySelector('${shelfTile}:not([data-active])')`);
  const now = new Date().toISOString();
  server.changeStates({ add: [{ ...shelf, state: 'on', last_changed: now, last_updated: now }] });
  await page.wait(`document.querySelector('${shelfTile}[data-active="true"]')`);

  await page.click(tile);
  await expectCall('turn_off', 'off');
  t.diagnostic('Quick Access hydrated and toggled the desk lamp');

  // The palette module can finish loading after the first tiles render.
  await page.wait("document.querySelector('#command-palette-btn')?.onclick");
  for (const type of ['rawKeyDown', 'keyUp'])
    await page.send('Input.dispatchKeyEvent', {
      type,
      key: 'k',
      code: 'KeyK',
      windowsVirtualKeyCode: 75,
      modifiers: process.platform === 'darwin' ? 4 : 2,
    });
  await page.wait("document.activeElement.matches('.command-palette-input')");
  await page.send('Input.insertText', { text: 'desk lamp' });
  const action = `[...document.querySelectorAll('.command-palette-result')].find(row=>/turn on/i.test(row.textContent) && /desk lamp/i.test(row.textContent))`;
  await page.wait(action);
  await page.evaluate(action + '.click()');
  await expectCall('turn_on', 'on');
  t.diagnostic('Command Search turned the desk lamp on');

  const pinned = (entry) =>
    entry.url.includes('mode=desktop-pin') && entry.url.includes('entityId=' + id);
  assert.equal(
    (await page.evaluate(`window.electronAPI.pinEntityToDesktop('${id}')`)).success,
    true
  );
  const pin = await app.pageFor(pinned);
  await pin.wait(`document.querySelector('.desktop-pin-light-power[data-active="true"]')`);
  update('off');
  await pin.wait(`document.querySelector('.desktop-pin-light-power[data-active="false"]')`);
  await page.evaluate(`window.electronAPI.unpinEntityFromDesktop('${id}')`);
  await waitFor('pin window to close', async () => !(await app.targets()).some(pinned));
  t.diagnostic('Desktop pin received live updates and closed');

  assert.equal(await page.evaluate("!!document.querySelector('#always-on-top')"), false);
  for (const button of ['cancel', 'save']) {
    await page.click('#settings-btn');
    await page.wait(
      "document.querySelector('#settings-modal:not(.hidden) #always-on-top')?.checked"
    );
    await page.click('#always-on-top');
    await page.wait("!document.querySelector('#always-on-top').checked");
    await page.click('#' + button + '-settings');
    await page.wait("document.querySelector('#settings-modal.hidden')");
    await waitFor(
      'saved alwaysOnTop after ' + button,
      () => app.readConfig().alwaysOnTop === (button === 'cancel')
    );
  }
  t.diagnostic('Lazy Settings cancelled and persisted edits');
});

test('first run advances from welcome to server confirmation', async (t) => {
  const { main } = await launch(t);
  await main.wait("document.querySelector('.first-run-onboarding:not(.hidden)')", 45000);
  await main.click('.first-run-actions .btn-primary');
  await main.click('.first-run-content input');
  await main.evaluate("document.querySelector('.first-run-content input').select()");
  await main.send('Input.insertText', { text: 'http://127.0.0.1:8123' });
  await main.click('.first-run-actions .btn-primary');
  await main.wait(
    "document.querySelector('.first-run-url')?.textContent.includes('127.0.0.1:8123')"
  );
});
