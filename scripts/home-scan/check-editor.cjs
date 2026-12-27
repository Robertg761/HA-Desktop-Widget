/* global document */
// Isolated Playwright page, disconnected demo only. Exercise the new floor
// workflow before the setup checks in the same temporary browser context.
const assert = require('node:assert/strict');
module.exports = async function checkEditor({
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
}) {
  const base = { version: 2, rooms: [], floors: [], skipped: [], pending: '' };
  const rect = {
    name: 'Room',
    areaId: '',
    height: 2.5,
    points: [
      [0, 0],
      [4, 0],
      [4, 3],
      [0, 3],
    ],
  };
  async function fresh(model = null) {
    if (await home.count()) await close();
    await page.evaluate((value) => {
      localStorage.clear();
      if (value) localStorage.setItem('3d-home:https://home.invalid', JSON.stringify(value));
    }, model);
    await open();
  }
  await open();
  await click('Draw room');
  await field('Room name').fill('Workshop');
  await field('Width (m)').fill('5');
  await page.keyboard.press('Escape');
  await home.waitFor({ state: 'detached' });
  await page.reload();
  await page.addScriptTag({ content: bundle });
  await open();
  await click('Resume');
  assert.equal(await field('Width (m)').inputValue(), '5');
  assert.equal(await field('Room name').inputValue(), 'Workshop');
  await click('Cancel');
  await screen('new-entry');
  await click('Build from areas');
  await screen('starter-pick');
  await click('Build map');
  await screen('starter');
  assert.equal((await saved()).rooms.length, 3);
  assert.equal((await saved()).floors.length, 2);
  await click('Measure room');
  await screen('unmeasured');
  const before = (await saved()).rooms[0].pins;
  await field('Measured width (m)').fill('4');
  await close();
  await open();
  await click('Resume');
  assert.equal(await field('Measured width (m)').inputValue(), '4');
  await field('Measured depth (m)').fill('3');
  await field('Measured height (m)').fill('2.4');
  await click('Apply dimensions');
  assert.ok(await home.locator('[data-corner]').count());
  await click('Save room');
  assert.ok(!(await saved()).rooms[0].schematic);
  assert.deepEqual(
    (await saved()).rooms[0].pins.map((p) => p.id),
    before.map((p) => p.id)
  );
  await fresh();
  await click('Draw room');
  await screen('keyboard-draw');
  await home.getByText('Trace a floor plan', { exact: true }).click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 500;
    canvas.height = 400;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#384054';
    ctx.fillRect(0, 0, 500, 400);
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 5;
    ctx.beginPath();
    [
      [0, 0],
      [500, 0],
      [500, 200],
      [250, 200],
      [250, 400],
      [0, 400],
    ].forEach(([x, z]) => ctx.lineTo(x, z));
    ctx.closePath();
    ctx.stroke();
    return canvas.toDataURL().split(',')[1];
  });
  await home
    .locator('input[accept*="image/png"]')
    .setInputFiles({ name: 'plan.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await field('Image width (m)').fill('5');
  await field('Image width (m)').press('Tab');
  const reference = home.locator('image');
  await reference.waitFor();
  const imageSize = await reference.boundingBox();
  assert.ok(Math.abs(imageSize.width / imageSize.height - 1.25) < 0.01);
  await click('Free trace');
  await screen('empty-trace');
  const points = [
    [0, 0],
    [5, 0],
    [5, 2],
    [2.5, 2],
    [2.5, 4],
    [0, 4],
  ];
  for (const [x, z] of points) {
    await field('Next X (m)').fill(String(x));
    await field('Next Z (m)').fill(String(z));
    await field('Next Z (m)').press('Enter');
  }
  await screen('new-trace');
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes('blob:'));
  await click('Remove image');
  assert.equal(await reference.count(), 0);
  await click('Finish trace');
  await click('3D view');
  await screen('new-3d');
  await click('Save room');
  assert.deepEqual((await saved()).rooms[0].points, points);
  await click('Edit room');
  await click('Zoom in');
  await click('Expand');
  await screen('expanded');
  await click('Mirror room');
  await click('Save room');
  assert.equal((await saved()).rooms[0].points[0][0], 5);
  await fresh({
    ...base,
    rooms: [rect, { ...rect, name: 'Room B', points: rect.points.map(([x, z]) => [x + 4.1, z]) }],
  });
  await click('Edit room');
  await home.getByText('Join rooms', { exact: true }).click();
  await field('This wall').selectOption('1');
  await field('Other wall').selectOption('3');
  await click('Preview join');
  await screen('joined');
  await click('Apply join');
  await click('Save room');
  assert.ok(Math.abs((await saved()).rooms[0].points[1][0] - 4.1) < 1e-6);
  await click('Edit room');
  await home.getByText('Position', { exact: true }).click();
  await field('X position (m)').fill('4.1');
  await field('X position (m)').press('Tab');
  assert.ok(await button('Save room').isDisabled());
  await screen('overlap');
  await close();
  await open();
  await click('Resume');
  await click('Cancel');
  await close();

  for (const total of [12, 32]) {
    const rooms = Array.from({ length: total }, (_, i) => ({
      ...rect,
      name: 'Room ' + (i + 1),
      points: rect.points.map(([x, z]) => [x + i * 4.1, z]),
    }));
    await fresh({ ...base, rooms });
    await click('Edit room');
    const hits = await home.locator('[data-corner]').evaluateAll(
      (nodes) =>
        nodes.filter((node) => {
          const box = node.getBoundingClientRect();
          return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === node;
        }).length
    );
    assert.equal(hits, 4);
    assert.equal(await home.locator('[data-wall]').count(), 4);
    await screen('editing-' + total);
    for (const i of [1, 2, 3, 0]) {
      await home.locator('[data-corner="' + i + '"]').click();
      assert.equal(await field('Corner').inputValue(), String(i));
      assert.equal(await field('Wall length (m)').inputValue(), i % 2 ? '3' : '4');
    }
    const scene = home.locator('.hs-scene');
    const corner = home.locator('[data-corner="1"]');
    const at = () => corner.evaluate((el) => Number(el.getAttribute('cx')));
    await scene.focus();
    const initial = await at();
    await scene.press('ArrowLeft');
    assert.ok((await at()) > initial);
    await scene.press('-');
    const zoomed = await at();
    assert.ok(zoomed < initial + 28);
    await field('Wall height (m)').fill('2.75');
    await field('Wall height (m)').press('Tab');
    assert.equal(await at(), zoomed);
    await click('Focus room');
    assert.ok(Math.abs((await at()) - initial) < 0.01);
    await close();
  }
  await page.evaluate(() => localStorage.clear());
  console.log(
    'Starter map, scaled image, keyboard trace, mirror, join, overlap, recovery and 32-room checks passed'
  );
};
