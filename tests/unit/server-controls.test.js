const fs = require('fs');
const path = require('path');

jest.mock('../../src/dialogs.js', () => ({ showConfirm: jest.fn(), showToast: jest.fn() }));
jest.mock('../../src/i18n.js', () => ({ t: (key, vars) => key.replace('{{name}}', vars?.name) }));

const { initializeServerControls, serverCommands } = require('../../src/server-controls.js');
const { showConfirm, showToast } = require('../../src/dialogs.js');

const home = { id: 'one', name: 'Home' };
const office = { id: 'two', name: 'Office' };
const registry = { activeId: home.id, servers: [home, office] };
const button = (action) => document.querySelector('[data-server-action="' + action + '"]');

beforeEach(() => {
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  const settingsHtml = fs.readFileSync(
    path.join(__dirname, '../../src/settings-content.html'),
    'utf8'
  );
  const page = new DOMParser().parseFromString(html, 'text/html');
  const settingsPage = new DOMParser().parseFromString(settingsHtml, 'text/html');
  document.body.replaceChildren(
    page.getElementById('header-server'),
    settingsPage.getElementById('server-settings')
  );
  window.electronAPI = { manageServer: jest.fn().mockResolvedValue({ registry }) };
  initializeServerControls(registry);
});

test('single server has no quick switch UI, but can add a named server in General', async () => {
  initializeServerControls({ activeId: home.id, servers: [home] });
  expect(document.querySelector('#header-server').hidden).toBe(true);
  expect(serverCommands()).toEqual([]);
  const input = document.querySelector('#server-name');
  input.value = ' Cabin ';
  input.oninput();
  expect(button('add').disabled).toBe(false);
  await button('add').onclick();
  expect(window.electronAPI.manageServer).toHaveBeenCalledWith({ action: 'add', name: 'Cabin' });
});

test('header and offline command use stable IDs and failed switches leave the current selection', async () => {
  const header = document.querySelector('#header-server');
  expect(header.hidden).toBe(false);
  window.electronAPI.manageServer.mockRejectedValueOnce(new Error('failed'));
  header.value = office.id;
  header.onchange();
  await Promise.resolve();
  expect(header.value).toBe(home.id);
  expect(showToast).toHaveBeenCalled();
  expect(serverCommands().map((command) => command.label)).toEqual(['Switch to Office']);
  await serverCommands()[0].run();
  expect(window.electronAPI.manageServer.mock.calls).toEqual([
    [{ action: 'switch', id: 'two' }],
    [{ action: 'switch', id: 'two' }],
  ]);
});

test('the active server cannot be removed and removal of another needs confirmation', async () => {
  const select = document.querySelector('#server-settings select');
  expect(button('remove').disabled).toBe(true);
  select.value = office.id;
  select.onchange();
  expect(button('remove').disabled).toBe(false);
  showConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await button('remove').onclick();
  expect(window.electronAPI.manageServer).not.toHaveBeenCalled();
  await button('remove').onclick();
  expect(window.electronAPI.manageServer).toHaveBeenCalledWith({ action: 'remove', id: office.id });
});
