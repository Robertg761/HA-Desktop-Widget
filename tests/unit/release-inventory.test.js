/** @jest-environment node */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { inventory, completePlatforms, platforms } = require('../../scripts/release-inventory.cjs');

test('only the same set of files with the same bytes can be signed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inventory-'));
  try {
    const dir = path.join(root, 'files');
    fs.mkdirSync(dir);
    const reference = path.join(root, 'expected');
    const check = () => inventory('verify', dir, reference);
    const app = path.join(dir, 'package.deb');
    fs.writeFileSync(app, 'one');
    fs.writeFileSync(path.join(dir, 'latest.yml'), 'manifest');
    inventory('record', dir, reference);
    check();
    expect(() => inventory('record', dir, reference)).toThrow();
    fs.writeFileSync(app, 'two');
    expect(check).toThrow('differ');
    fs.unlinkSync(app);
    expect(check).toThrow('differ');
    fs.writeFileSync(app, 'one');
    fs.writeFileSync(path.join(dir, 'extra.exe'), 'extra');
    expect(check).toThrow('differ');
    fs.writeFileSync(path.join(dir, 'SHA256SUMS'), 'forged');
    expect(check).toThrow('Unexpected');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
test('all six original, unexpired bundles with digests are required', () => {
  const items = platforms.map((name, i) => ({
    name,
    id: i + 1,
    expired: false,
    digest: 'sha256:' + 'a'.repeat(64),
  }));
  expect(completePlatforms(items)).toBe(true);
  expect(completePlatforms(items.slice(1))).toBe(false);
  expect(completePlatforms([...items, items[0]])).toBe(false);
  items[0].expired = true;
  expect(completePlatforms(items)).toBe(false);
});
