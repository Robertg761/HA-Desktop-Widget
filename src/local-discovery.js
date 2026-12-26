// Both the wizard and Settings use the addresses main has verified. Only the wizard starts a
// search on its own. Choosing a result is an edit, just like typing the address.
import { disableControlsKeepingFocus } from './dialogs.js';
import { createActionButton, createTextElement } from './dom-elements.js';
import { t } from './i18n.js';
import log from './logger.js';

// Settings can change language while a scan or its results are still on screen.
function setLabel(node, key) {
  node.dataset.i18n = key;
  node.textContent = t(key);
}

export function renderLocalDiscovery(input, { id, actionRow, autoScan = false, onSelect }) {
  if (!input || typeof window.electronAPI?.discoverHomeAssistant !== 'function') return;

  const section = document.createElement('div');
  section.id = id;
  section.className = 'ha-discovery';
  const header = document.createElement('div');
  header.className = 'ha-discovery-header';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const scan = createActionButton(
    '',
    actionRow ? 'btn btn-link btn-sm' : 'btn btn-secondary btn-sm',
    runScan
  );
  setLabel(scan, 'Scan local network');
  scan.hidden = autoScan;
  scan.setAttribute('aria-controls', id);
  const list = document.createElement('div');
  list.className = 'ha-discovery-list';
  header.append(status);
  (actionRow || header).appendChild(scan);
  section.append(header, list);
  input.after(section);

  function showStatus(key, { showHint = false } = {}) {
    const message = document.createElement('span');
    setLabel(message, key);
    status.replaceChildren(message);
    if (showHint && window.electronAPI.platform === 'darwin') {
      const hint = document.createElement('span');
      setLabel(
        hint,
        'On macOS 15 or later, check System Settings > Privacy & Security > Local Network.'
      );
      status.append(' ', hint);
    }
  }

  function addServer(server) {
    const item = createActionButton('', 'ha-discovery-item', () => {
      input.value = server.url;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      onSelect?.();
      input.focus();
      // Leave room for Connect in Settings. The wizard keeps the alternatives in place.
      if (actionRow) {
        status.replaceChildren();
        list.replaceChildren();
      }
    });
    const name = createTextElement('bdi', '', server.name || 'Home Assistant');
    const url = createTextElement('bdi', 'ha-discovery-url', server.url);
    url.dir = 'ltr';
    item.append(name, url);
    list.appendChild(item);
  }

  async function runScan() {
    const reenable = disableControlsKeepingFocus([scan]);
    scan.setAttribute('aria-busy', 'true');
    showStatus('Scanning local network...');
    list.replaceChildren();
    // In a short widget the URL can already be behind the floating Save button. Reveal the
    // search there, without taking focus or following someone who scrolls away during the scan.
    const panel = actionRow?.closest('.modal-body');
    if (panel) section.scrollIntoView?.({ block: 'nearest' });
    const scrollTop = panel?.scrollTop;
    const focused = document.activeElement;
    try {
      const result = await window.electronAPI.discoverHomeAssistant();
      // Leaving a step or closing Settings removes the section, even if it has since reopened.
      if (!section.isConnected) return;
      const servers = Array.isArray(result?.servers) ? result.servers : [];
      if (!servers.length) {
        showStatus('No local Home Assistant servers found.', { showHint: true });
        return;
      }
      showStatus('Found on your local network:');
      servers.forEach(addServer);
    } catch (error) {
      log.warn('Local Home Assistant discovery failed:', error);
      if (section.isConnected) showStatus('Could not scan the local network.', { showHint: true });
    } finally {
      setLabel(scan, 'Scan again');
      scan.hidden = false;
      scan.removeAttribute('aria-busy');
      if (
        panel &&
        section.isConnected &&
        panel.scrollTop === scrollTop &&
        document.activeElement === focused
      ) {
        section.scrollIntoView?.({ block: 'nearest' });
      }
      reenable();
    }
  }

  if (autoScan) void runScan();
  return () => {
    scan.remove();
    section.remove();
  };
}
