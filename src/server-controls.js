import { t } from './i18n.js';
import { showConfirm, showToast } from './dialogs.js';

let registry;

export function serverCommands() {
  return (registry?.servers || [])
    .filter(({ id }) => id !== registry.activeId)
    .map(({ id, name }) => ({
      id: 'server-' + id,
      label: t('Switch to {{name}}', { name }),
      keywords: 'server home ' + t('Servers'),
      icon: 'home',
      run: () => change({ action: 'switch', id }),
    }));
}

async function change(request) {
  try {
    const result = await window.electronAPI.manageServer(request);
    initializeServerControls(result.registry);
  } catch {
    showToast(t('Could not change servers.'), 'error', 3500);
  }
}

function populate(select) {
  select.replaceChildren(...registry.servers.map(({ name, id }) => new Option(name, id)));
  select.value = registry.activeId;
}

export function initializeServerControls(initial) {
  registry = initial;
  const header = document.getElementById('header-server');
  if (!header || !registry) return;
  header.hidden = registry.servers.length < 2;
  if (!header.hidden) {
    populate(header);
    header.title = header.selectedOptions[0].text;
    header.onchange = () => {
      const id = header.value;
      header.value = registry.activeId;
      void change({ action: 'switch', id });
    };
  }
  renderServerSettings();
}

export function renderServerSettings() {
  const section = document.getElementById('server-settings');
  if (!section || !registry) return;
  section.hidden = false;
  const select = section.querySelector('select');
  const input = section.querySelector('input');
  const add = section.querySelector('[data-server-action="add"]');
  const rename = section.querySelector('[data-server-action="rename"]');
  const remove = section.querySelector('[data-server-action="remove"]');
  const activate = section.querySelector('[data-server-action="switch"]');
  populate(select);
  const selected = () => registry.servers.find(({ id }) => id === select.value);
  const update = () => {
    const server = selected();
    const name = input.value.trim();
    add.disabled = !name || registry.servers.some((item) => item.name === name);
    rename.disabled = add.disabled || !server;
    remove.disabled = activate.disabled = !server || server.id === registry.activeId;
  };
  input.oninput = update;
  select.onchange = () => {
    input.value = selected().name;
    update();
  };
  select.onchange();
  add.onclick = () => change({ action: 'add', name: input.value.trim() });
  rename.onclick = () => change({ action: 'rename', id: select.value, name: input.value.trim() });
  activate.onclick = () => change({ action: 'switch', id: select.value });
  remove.onclick = async () => {
    const { name, id } = selected();
    if (
      await showConfirm(
        t('Remove'),
        t('Delete the sign-in and local settings for “{{name}}”?', { name }),
        { confirmText: t('Remove'), confirmClass: 'btn-danger' }
      )
    ) {
      await change({ action: 'remove', id });
    }
  };
}
