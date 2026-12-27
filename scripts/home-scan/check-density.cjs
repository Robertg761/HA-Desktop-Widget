/* global window, document */
const assert = require('node:assert/strict');

// Use the actual SVG in the narrow widget, including its viewBox scaling and
// hit testing. Counting DOM nodes alone misses markers occluded by siblings.
module.exports = async function checkDensity({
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
}) {
  for (const [total, perDevice] of [
    [40, 1],
    [128, 1],
    [129, 4],
  ]) {
    const entities = await page.evaluate(
      ({ total, perDevice }) => {
        const { state } = window.testHome;
        const states = {},
          registry = [];
        for (let i = 0; i < total; i++) {
          const id = 'sensor.temperature_' + i;
          states[id] = {
            entity_id: id,
            state: (19 + 0.1 * i).toFixed(1),
            attributes: {
              friendly_name: 'Temperature ' + (i + 1),
              unit_of_measurement: '°C',
              device_class: 'temperature',
            },
          };
          registry.push({
            entity_id: id,
            id: 'reg' + i,
            device_id: 'dev' + Math.floor(i / perDevice),
            area_id: 'demo_room',
          });
        }
        state.setStates(states);
        state.setEntityRegistry(registry);
        const rect = {
          name: 'Room',
          areaId: 'demo_room',
          height: 2.5,
          points: [
            [0, 0],
            [4, 0],
            [4, 3],
            [0, 3],
          ],
        };
        localStorage.clear();
        localStorage.setItem(
          '3d-home:https://home.invalid',
          JSON.stringify({ version: 2, rooms: [rect], floors: [], skipped: [], pending: '' })
        );
        return Object.keys(states);
      },
      { total, perDevice }
    );
    await open();
    await click('Place devices');
    await click('Place automatically');
    assert.equal(await button('Place automatically').count(), 0);
    if (total > 128) assert.match(await home.innerText(), /1 unplaced at the marker limit/);
    await click('Save layout');
    const pins = (await saved()).rooms[0].pins;
    assert.equal(pins.length, Math.min(total, 128));
    const distinct = new Set(pins.map((p) => p.u + ',' + p.v));
    assert.equal(distinct.size, pins.length / perDevice);
    for (const plan of [false, true]) {
      if (plan) await click('Floor plan');
      const nodes = home.locator('.hs-scene [data-device],.hs-scene [data-cluster]');
      await home.locator('.hs-scene').scrollIntoViewIfNeeded();
      const stats = await nodes.evaluateAll((groups) =>
        groups.map((node) => {
          const target = node.dataset.cluster ? node : node.querySelector(':scope > g');
          const b = target.getBoundingClientRect();
          const hit = document
            .elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
            ?.closest('[data-device],[data-cluster]');
          return {
            hit: hit === node,
            ids: node.dataset.cluster?.split(' ') || [node.dataset.device],
          };
        })
      );
      assert.deepEqual(stats.flatMap((s) => s.ids).sort(), pins.map((p) => p.id).sort());
      assert.ok(
        stats.every((s) => s.hit),
        'Occluded markers ' + JSON.stringify(stats.filter((s) => !s.hit))
      );
      if (perDevice > 1) assert.ok(stats.length <= Math.ceil(total / perDevice));
      console.log(
        total +
          ' entities, ' +
          stats.length +
          '/' +
          stats.length +
          ' reachable ' +
          (plan ? 'plan' : '3D') +
          ' targets'
      );
    }
    await screen('dense-' + total);
    const cluster = home.locator('[data-cluster]').first();
    const members = (await cluster.getAttribute('data-cluster')).split(' ');
    await cluster.click();
    const chooser = home.locator('.hs-chooser');
    await chooser.waitFor();
    assert.equal(await chooser.getByRole('button').count(), members.length + 1);
    for (const id of members) assert.ok((await chooser.innerText()).includes(id));
    assert.deepEqual(await calls(), []);
    await chooser.getByRole('button', { name: 'Back' }).click();
    await field('Filter').selectOption('lights');
    assert.equal(await home.locator('.hs-device-row').count(), 0);
    await field('Filter').selectOption('sensors');
    assert.equal(await home.locator('.hs-device-row').count(), total);
    if (total > 128) {
      const unplaced = entities.find((id) => !pins.some((p) => p.id === id));
      const name = 'Temperature ' + (Number(unplaced.split('_').pop()) + 1);
      await field('Search devices').fill(name);
      const row = home.locator('.hs-device-row').filter({ hasText: name + ' · ' });
      assert.ok(await row.isVisible());
    }
    await close();
  }
  await page.evaluate(() => localStorage.clear());
};
