'use strict';

const simple = new Set(['show', 'hide', 'toggle', 'search', 'right-now']);
const power = new Set(['turn_on', 'turn_off', 'toggle']);
const actions = new Map([
  ['light', power],
  ['fan', power],
  ['switch', power],
  ['button', new Set(['press'])],
  ['input_button', new Set(['press'])],
  ['cover', new Set(['open', 'close'])],
]);

function entityCommand(action, entityId) {
  if (!entityId || entityId.length > 255 || !/^[a-z_]+\.[a-z0-9_]+$/.test(entityId)) return null;
  const [domain, object] = entityId.split('.');
  if (['constructor', 'prototype', '__proto__', 'all'].includes(object)) return null;
  if (!actions.get(domain)?.has(action)) return null;
  return { kind: 'entity', action, entityId, confirm: domain !== 'light' && domain !== 'fan' };
}

function pageCommand(page) {
  if (!page || page.length > 256 || page !== page.trim() || /^\.{1,2}$/.test(page)) return null;
  if (/[\p{Cc}\p{Zl}\p{Zp}\\/?#%]/u.test(page)) return null;
  return { kind: 'page', page };
}

// Parse the original segments. URL normalisation would silently remove dot segments,
// tabs and newlines before we could reject them. Only a page name needs decoding.
/**
 * @param {unknown} raw
 */
function parseUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 4096 || !/^hadw:\/\//i.test(raw)) return null;
  if (/[\s\\?#]/u.test(raw)) return null;
  const [host, ...parts] = raw.slice(7).split('/');
  const kind = host.toLowerCase();
  if (simple.has(kind) && (!parts.length || (parts.length === 1 && !parts[0]))) return { kind };
  if (kind === 'entity' && parts.length === 2) return entityCommand(...parts);
  if (kind !== 'page' || parts.length !== 1) return null;
  try {
    return pageCommand(decodeURIComponent(parts[0]));
  } catch {
    return null;
  }
}

// undefined leaves a normal launch (including Omarchy's legacy bare entity id)
// alone. null consumes a malformed or ambiguous request without falling back to show.
/**
 * @param {string[]} argv
 */
function parseArgv(argv) {
  const args = argv.filter(
    (arg) =>
      typeof arg === 'string' &&
      /^(?:hadw:|--(?:show|hide|toggle|search|right-now|page|entity-action|entity-controls|entity-toggle)(?:=|$))/i.test(
        arg
      )
  );
  if (!args.length) return undefined;
  // Linux desktop entries use --show %U. A URL replaces the menu's default action.
  if (args.length === 2 && args.includes('--show')) {
    const url = args.find((arg) => /^hadw:/i.test(arg));
    if (url) return parseUrl(url);
  }
  if (args.length > 1) return null;
  const [arg] = args;
  if (/^hadw:/i.test(arg)) return parseUrl(arg);
  if (simple.has(arg.slice(2))) return { kind: arg.slice(2) };
  if (arg.startsWith('--page=')) return pageCommand(arg.slice(7));
  if (arg.startsWith('--entity-action=') && arg.includes('/')) {
    const parts = arg.slice('--entity-action='.length).split('/');
    return parts.length === 2 ? entityCommand(...parts) : null;
  }
  return arg.startsWith('--entity-') ? undefined : null;
}

function resolvePage(pages, target) {
  const exact = pages.find((page) => page.id === target);
  if (exact) return exact.id;
  const matches = pages.filter((page) => page.name === target);
  return matches.length === 1 ? matches[0].id : null;
}

// Keep only the latest navigation and entity request during startup. Never
// replay an action after a long outage, a disabled setting or a renderer reload.
function createDelivery({ enabled, connected, send, confirm, now = Date.now }) {
  let ready = false;
  let navigation;
  let pending;
  let confirming = false;
  let generation = 0;

  async function flush() {
    if (!ready) return;
    if (navigation) {
      const command = navigation;
      navigation = null;
      send(command);
    }
    if (!pending) return;
    const { command, expires } = pending;
    if (!enabled() || now() >= expires) {
      pending = null;
      return;
    }
    if (!connected()) return;
    pending = null;
    if (command.confirm) {
      if (confirming) return;
      confirming = true;
      const session = generation;
      try {
        if (!(await confirm(command))) return;
      } finally {
        confirming = false;
      }
      if (session !== generation || !enabled() || !connected() || now() >= expires) return;
    }
    send(command);
  }

  return {
    accept(command) {
      if (command.kind === 'entity') {
        if (ready && (!enabled() || !connected())) return;
        pending = { command, expires: now() + 30000 };
      } else {
        navigation = command;
      }
      return flush();
    },
    loaded() {
      ready = true;
      return flush();
    },
    reset() {
      generation++;
      if (ready) pending = null;
      ready = false;
    },
    flush,
  };
}

module.exports = { parseArgv, parseUrl, resolvePage, createDelivery };
