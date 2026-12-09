jest.mock('../../src/settings.js', () => ({ refreshRestoredDashboardSettings: jest.fn() }));
jest.mock('../../src/ui.js', () => ({ restoreDashboard: jest.fn() }));
const websocket = require('../../src/websocket.js').default;
const state = require('../../src/state.js').default;
const { initializeDashboardTools, diagnosticsReport } = require('../../src/dashboard-tools.js');

// Edits less than 30 s apart share one restore point, so the tests hold the clock and move it on
// themselves. Only Date is faked; the timers the dialogs wait on stay real.
const holdClock = () =>
  jest.useFakeTimers({
    now: new Date('2026-10-05T10:00:00Z'),
    doNotFake: [
      'nextTick',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'performance',
      'hrtime',
    ],
  });
const passSeconds = (seconds) => jest.setSystemTime(Date.now() + seconds * 1000);

test('diagnostics record lifecycle events without copying sensitive server or error content', async () => {
  window.electronAPI = { platform: 'linux', getAppVersion: jest.fn(async () => '3.11.0') };
  state.setConfig({ homeAssistant: { url: 'http://private-host', token: 'secret-token' } });
  initializeDashboardTools();
  await Promise.resolve();
  websocket.emit('connect-attempt');
  websocket.emit('message', { type: 'auth_ok', ha_version: '2026.9.3' });
  websocket.emit('message', {
    type: 'result',
    success: true,
    result: [{ entity_id: 'sensor.private', state: 'secret-state' }],
  });
  websocket.emit('error', new Error('secret-token http://private-host'));
  websocket.emit('close', { intentional: false });
  websocket.emit('connect-attempt');
  websocket.emit('connect-attempt');
  let report = diagnosticsReport();
  expect(report).toMatchObject({
    appVersion: '3.11.0',
    platform: 'linux',
    homeAssistantVersion: '2026.9.3',
    reconnects: 0,
    recentIssues: [{ reason: 'connection_error', recoveredAt: null, reconnectAttempts: 2 }],
  });
  expect(report.lastConnectedAt).toBeTruthy();
  expect(report.lastUpdateAt).toBeTruthy();

  // The drop stays in the report after the connection recovers.
  websocket.emit('message', { type: 'auth_ok', ha_version: '2026.9.3' });
  report = diagnosticsReport();
  expect(report.reconnects).toBe(1);
  expect(report.recentIssues).toHaveLength(1);
  expect(report.recentIssues[0].startedAt).toBeTruthy();
  expect(report.recentIssues[0].recoveredAt).toBe(report.lastConnectedAt);
  // Reconnecting on purpose (new settings) is not an outage.
  websocket.emit('close', { intentional: true });
  expect(diagnosticsReport().recentIssues).toHaveLength(1);
  expect(JSON.stringify(diagnosticsReport())).not.toMatch(/private|secret/);
  websocket.removeAllListeners();
  delete window.electronAPI;
});

test('diagnostics name the operating system and its version from the main process', async () => {
  jest.resetModules();
  const {
    initializeDashboardTools: initialize,
    diagnosticsReport: report,
  } = require('../../src/dashboard-tools.js');
  const currentSocket = require('../../src/websocket.js').default;
  window.electronAPI = {
    platform: 'linux',
    getOsInfo: jest.fn(async () => ({
      platform: 'linux',
      release: '6.8.0-45-generic',
      distro: 'Ubuntu 24.04.1 LTS',
    })),
  };
  initialize();
  await Promise.resolve();
  await Promise.resolve();
  expect(report().os).toBe('Ubuntu 24.04.1 LTS (linux 6.8.0-45-generic)');
  currentSocket.removeAllListeners();
  delete window.electronAPI;
});

test('diagnostics count a reconnect only when the connection was lost, not when it was reopened on purpose', () => {
  jest.resetModules();
  const {
    initializeDashboardTools: initialize,
    diagnosticsReport: report,
  } = require('../../src/dashboard-tools.js');
  const currentSocket = require('../../src/websocket.js').default;
  initialize();

  currentSocket.emit('message', { type: 'auth_ok' });
  // New settings close the socket on purpose and connect again: no outage, no reconnect.
  currentSocket.emit('close', { intentional: true });
  currentSocket.emit('message', { type: 'auth_ok' });
  expect(report().reconnects).toBe(0);

  currentSocket.emit('close', { intentional: false });
  currentSocket.emit('message', { type: 'auth_ok' });
  expect(report().reconnects).toBe(1);
  currentSocket.removeAllListeners();
});

test('diagnostics tell a timed-out connection from a closed one', () => {
  jest.resetModules();
  const {
    initializeDashboardTools: initialize,
    diagnosticsReport: report,
  } = require('../../src/dashboard-tools.js');
  const currentSocket = require('../../src/websocket.js').default;
  initialize();

  currentSocket.emit('close', { intentional: false, reason: 'timeout' });
  expect(report().recentIssues.map((issue) => issue.reason)).toEqual(['connection_timeout']);

  currentSocket.emit('message', { type: 'auth_ok' });
  currentSocket.emit('close', { intentional: false });
  expect(report().recentIssues.map((issue) => issue.reason)).toEqual([
    'connection_closed',
    'connection_timeout',
  ]);
  currentSocket.removeAllListeners();
});

test('diagnostics count a first snapshot that ran out of time as a timeout', () => {
  jest.resetModules();
  const {
    initializeDashboardTools: initialize,
    diagnosticsReport: report,
  } = require('../../src/dashboard-tools.js');
  const currentSocket = require('../../src/websocket.js').default;
  initialize();

  currentSocket.emit('close', { intentional: false, reason: 'snapshot-timeout' });
  expect(report().recentIssues.map((issue) => issue.reason)).toEqual(['connection_timeout']);
  currentSocket.removeAllListeners();
});

test('the open report refreshes when the reconnect state snapshot arrives', () => {
  jest.resetModules();
  jest.useFakeTimers({ now: new Date('2026-09-23T10:00:00Z') });
  const { initializeDashboardTools: initialize } = require('../../src/dashboard-tools.js');
  const currentSocket = require('../../src/websocket.js').default;
  document.body.innerHTML = '<button id="connection-diagnostics-btn">Diagnostics</button>';
  initialize();
  document.getElementById('connection-diagnostics-btn').click();
  const report = () => JSON.parse(document.querySelector('.diagnostics-report').value);
  jest.setSystemTime(new Date('2026-09-23T10:05:00Z'));
  currentSocket.emit('message', { type: 'auth_ok' });
  expect(report().lastUpdateAt).toBeNull();
  jest.setSystemTime(new Date('2026-09-23T10:05:01Z'));
  currentSocket.emit('message', {
    type: 'result',
    success: true,
    result: [{ entity_id: 'light.kitchen', state: 'on' }],
  });
  expect(report().lastUpdateAt).toBe('2026-09-23T10:05:01.000Z');
  document.querySelectorAll('.dashboard-tools-modal').forEach((modal) => modal.remove());
  currentSocket.removeAllListeners();
  jest.useRealTimers();
});

test('repeated clicks focus the open tool dialog instead of stacking another', () => {
  jest.resetModules();
  const {
    initializeDashboardTools: initialize,
    showDashboardHistory,
  } = require('../../src/dashboard-tools.js');
  const currentSocket = require('../../src/websocket.js').default;
  document.body.innerHTML = '<button id="connection-diagnostics-btn">Diagnostics</button>';
  initialize();
  const button = document.getElementById('connection-diagnostics-btn');
  button.click();
  button.click();
  expect(document.querySelectorAll('.dashboard-tools-modal').length).toBe(1);
  expect(document.activeElement).toBe(document.querySelector('.dashboard-tools-modal .close-btn'));
  showDashboardHistory();
  showDashboardHistory();
  expect(document.querySelectorAll('.dashboard-tools-modal').length).toBe(2);
  document.querySelectorAll('.dashboard-tools-modal').forEach((modal) => modal.remove());
  currentSocket.removeAllListeners();
});

describe('tool dialogs and the keyboard', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  let currentSocket;
  let tools;

  beforeEach(() => {
    holdClock();
    jest.resetModules();
    tools = require('../../src/dashboard-tools.js');
    currentSocket = require('../../src/websocket.js').default;
    require('../../src/state.js').default.setConfig({ homeAssistant: { url: 'http://server' } });
    localStorage.clear();
    document.body.innerHTML =
      '<button id="connection-diagnostics-btn">Diagnostics</button><div id="toast-container"></div>';
    tools.initializeDashboardTools();
  });

  afterEach(() => {
    document.querySelectorAll('.dashboard-tools-modal').forEach((modal) => modal.remove());
    currentSocket.removeAllListeners();
    jest.useRealTimers();
  });

  test('Escape closes the diagnostics dialog, stops its live updates and returns focus to the button', async () => {
    const opener = document.getElementById('connection-diagnostics-btn');
    opener.focus();
    opener.click();
    await tick();
    const modal = document.querySelector('.dashboard-tools-modal');
    expect(modal.getAttribute('role')).toBe('dialog');
    expect(modal.getAttribute('aria-modal')).toBe('true');
    // Focus starts inside the dialog, past the header's Close button.
    expect(modal.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(modal.querySelector('.close-btn'));
    expect(currentSocket.listenerCount('message')).toBeGreaterThan(0);
    const listeners = currentSocket.listenerCount('message');

    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(document.querySelector('.dashboard-tools-modal')).toBeNull();
    expect(currentSocket.listenerCount('message')).toBeLessThan(listeners);
    expect(document.activeElement).toBe(opener);
  });

  test('a backdrop press closes the restore dialog, but a press that began inside it does not', async () => {
    tools.showDashboardHistory();
    await tick();
    const modal = document.querySelector('.dashboard-tools-modal');
    const inside = modal.querySelector('.modal-content');

    inside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.querySelector('.dashboard-tools-modal')).not.toBeNull();

    modal.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    modal.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(document.querySelector('.dashboard-tools-modal')).toBeNull();
  });

  test('names each restore point by its date and says how much it holds', async () => {
    const { rememberDashboard } = require('../../src/dashboard-history.js');
    const layout = (name, entityIds) => ({
      homeAssistant: { url: 'http://server' },
      customTabs: [
        { id: name, name, entityIds },
        { id: `${name}-2`, name: `${name} two`, entityIds: ['light.a'] },
      ],
    });
    rememberDashboard(layout('One', ['light.a', 'light.b']), layout('Two', []));
    passSeconds(60);
    rememberDashboard(layout('Two', []), layout('Three', ['light.c']));

    tools.showDashboardHistory();
    await tick();

    const rows = [...document.querySelectorAll('.dashboard-restore-entry')];
    expect(rows).toHaveLength(2);
    const dates = rows.map((row) => row.querySelector('.dashboard-restore-date').textContent);
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(
      dates.map((date) => `Restore layout from ${date}`)
    );
    expect(rows.map((row) => row.querySelector('.dashboard-restore-count').textContent)).toEqual([
      'Pages: 2 · Tiles: 1',
      'Pages: 2 · Tiles: 3',
    ]);
  });

  test('lists the pages and counts what they hold in the way of the language', async () => {
    const { rememberDashboard } = require('../../src/dashboard-history.js');
    const i18n = require('../../src/i18n.js');
    const layout = (tabs) => ({ homeAssistant: { url: 'http://server' }, customTabs: tabs });
    rememberDashboard(
      layout([
        { id: 'home', name: 'Home', entityIds: ['light.a', 'light.b'] },
        { id: 'spare', name: 'Spare', entityIds: [] },
      ]),
      layout([])
    );
    // Arabic writes its own comma between items, and on a computer set to Egypt, Arabic-Indic
    // digits; a hard-coded ", " and raw counts put Latin ones beside them.
    i18n.setLocaleBootstrap({ systemLocale: 'ar-EG', activeLocale: 'ar', messages: {} });
    try {
      tools.showDashboardHistory();
      await tick();
      expect(document.querySelector('.dashboard-restore-pages').textContent).toBe('Home، Spare');
      expect(document.querySelector('.dashboard-restore-count').textContent).toBe(
        'Pages: ٢ · Tiles: ٢'
      );
    } finally {
      i18n.setLocaleBootstrap({ systemLocale: '', activeLocale: 'en', messages: {} });
    }
  });

  test('names a restore point’s unnamed pages in today’s language, not the one it was saved in', async () => {
    const { rememberDashboard } = require('../../src/dashboard-history.js');
    const layout = (tabs) => ({ homeAssistant: { url: 'http://server' }, customTabs: tabs });
    const saved = layout([
      { id: 'default', name: 'Alle', nameIsDefault: true, entityIds: ['light.a'] },
      { id: 'kitchen', name: 'Küche', entityIds: [] },
    ]);
    rememberDashboard(saved, layout([]));

    tools.showDashboardHistory();
    await tick();

    expect(document.querySelector('.dashboard-restore-pages').textContent).toBe('Home, Küche');
  });

  test('names a restore point’s stored unnamed pages too, which the server keeps with an empty name', async () => {
    const { rememberDashboard } = require('../../src/dashboard-history.js');
    const layout = (tabs) => ({ homeAssistant: { url: 'http://server' }, customTabs: tabs });
    // What main stores and returns for a page nobody named: an empty name and no marker.
    const saved = layout([
      { id: 'default', name: '', entityIds: ['light.a'] },
      { id: 'second', name: '   ', entityIds: [] },
      { id: 'kitchen', name: 'Küche', entityIds: [] },
    ]);
    rememberDashboard(saved, layout([]));

    tools.showDashboardHistory();
    await tick();

    expect(document.querySelector('.dashboard-restore-pages').textContent).toBe(
      'Home, View 2, Küche'
    );
  });

  test('a failed restore keeps focus on the restore point that was pressed', async () => {
    const { rememberDashboard } = require('../../src/dashboard-history.js');
    const { restoreDashboard } = require('../../src/ui.js');
    const layout = (name) => ({
      homeAssistant: { url: 'http://server' },
      customTabs: [{ id: name, name, entityIds: [] }],
    });
    rememberDashboard(layout('One'), layout('Two'));
    passSeconds(60);
    rememberDashboard(layout('Two'), layout('Three'));
    restoreDashboard.mockRejectedValueOnce(new Error('offline'));

    tools.showDashboardHistory();
    await tick();
    const rows = [...document.querySelectorAll('.dashboard-restore-entry')];
    expect(rows.length).toBeGreaterThan(1);
    rows[1].focus();
    rows[1].click();
    await tick();

    // Disabling the buttons while the restore runs must not drop focus to the page behind.
    expect(document.querySelector('.dashboard-tools-modal')).not.toBeNull();
    expect(rows.every((row) => !row.disabled)).toBe(true);
    expect(document.activeElement).toBe(rows[1]);
    expect(document.querySelector('#toast-container .toast.error')).not.toBeNull();
  });
});

test('Undo follows server history and remains disabled while restoring', async () => {
  jest.resetModules();
  const currentState = require('../../src/state.js').default;
  const { rememberDashboard } = require('../../src/dashboard-history.js');
  const {
    initializeDashboardTools: initialize,
    refreshDashboardUndoState,
  } = require('../../src/dashboard-tools.js');
  const { restoreDashboard } = require('../../src/ui.js');
  const currentSocket = require('../../src/websocket.js').default;
  localStorage.clear();
  const a = {
    homeAssistant: { url: 'http://server-a' },
    customTabs: [{ id: 'one', name: 'One', entityIds: [] }],
  };
  const b = { ...a, homeAssistant: { url: 'http://server-b' } };
  rememberDashboard(b, { ...b, customTabs: [{ id: 'two', name: 'Two', entityIds: [] }] });
  currentState.setConfig(a);
  document.body.innerHTML = '<button id="undo-dashboard-btn" disabled>Undo</button>';
  initialize();
  const undo = document.getElementById('undo-dashboard-btn');
  expect(undo.disabled).toBe(true);
  currentState.setConfig(b);
  refreshDashboardUndoState();
  expect(undo.disabled).toBe(false);
  let finishRestore;
  restoreDashboard.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishRestore = resolve;
      })
  );
  const pending = undo.onclick();
  refreshDashboardUndoState();
  window.dispatchEvent(new Event('dashboard-history-changed'));
  expect(undo.disabled).toBe(true);
  await undo.onclick();
  expect(restoreDashboard).toHaveBeenCalledTimes(1);
  finishRestore();
  await pending;
  expect(undo.disabled).toBe(true);
  currentState.setConfig(a);
  refreshDashboardUndoState();
  expect(undo.disabled).toBe(true);
  currentSocket.removeAllListeners();
  localStorage.clear();
});

test('Undo keeps the layout it replaced restorable and steps further back next time', async () => {
  holdClock();
  jest.resetModules();
  const currentState = require('../../src/state.js').default;
  const { rememberDashboard, readDashboardHistory } = require('../../src/dashboard-history.js');
  const {
    initializeDashboardTools: initialize,
    showDashboardHistory,
  } = require('../../src/dashboard-tools.js');
  const { restoreDashboard } = require('../../src/ui.js');
  const currentSocket = require('../../src/websocket.js').default;
  localStorage.clear();
  const layout = (...names) => ({
    homeAssistant: { url: 'http://server' },
    customTabs: names.map((name) => ({ id: name, name, entityIds: [] })),
  });
  // Like the real restore, saving the restored layout remembers the one it replaces.
  restoreDashboard.mockImplementation(async (restored, { activeTabId, undo = false } = {}) => {
    const next = { ...currentState.CONFIG, ...restored, activeTabId };
    rememberDashboard(currentState.CONFIG, next, { wholeLayout: true, undone: undo });
    currentState.setConfig(next);
  });
  const edit = (next) => {
    rememberDashboard(currentState.CONFIG, next);
    currentState.setConfig(next);
  };
  currentState.setConfig({ ...layout('All'), activeTabId: 'All' });
  edit({ ...layout('All', 'Kitchen'), activeTabId: 'Kitchen' });
  edit({ ...layout('All', 'Kitchen', 'Bedroom'), activeTabId: 'Bedroom' });
  document.body.innerHTML = '<button id="undo-dashboard-btn">Undo</button>';
  initialize();
  const undo = document.getElementById('undo-dashboard-btn');

  await undo.onclick();
  expect(restoreDashboard).toHaveBeenLastCalledWith(expect.anything(), {
    activeTabId: 'Kitchen',
    undo: true,
  });
  expect(currentState.CONFIG.customTabs.map((tab) => tab.name)).toEqual(['All', 'Kitchen']);
  let history = readDashboardHistory(currentState.CONFIG);
  expect(history[0]).toMatchObject({ undone: true });
  expect(history[0].layout.customTabs.map((tab) => tab.name)).toEqual([
    'All',
    'Kitchen',
    'Bedroom',
  ]);

  // A second Undo goes back another step rather than redoing the first.
  await undo.onclick();
  expect(currentState.CONFIG.customTabs.map((tab) => tab.name)).toEqual(['All']);
  history = readDashboardHistory(currentState.CONFIG);
  expect(history.map((entry) => entry.layout.customTabs.length)).toEqual([2, 3]);
  expect(history.every((entry) => entry.undone)).toBe(true);
  expect(undo.disabled).toBe(true);

  // Both undone layouts can still be brought back from Restore dashboard. The restore point the
  // two edits made together is the layout on screen now, so it is not listed.
  showDashboardHistory();
  const rows = [...document.querySelectorAll('.dashboard-restore-entry')];
  expect(rows.map((row) => row.querySelector('.dashboard-restore-pages').textContent)).toEqual([
    'All, Kitchen',
    'All, Kitchen, Bedroom',
  ]);
  expect(rows.map((row) => row.textContent.includes('Before undo'))).toEqual([true, true]);
  rows[1].click();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(currentState.CONFIG.customTabs.map((tab) => tab.name)).toEqual([
    'All',
    'Kitchen',
    'Bedroom',
  ]);
  expect(currentState.CONFIG.activeTabId).toBe('Bedroom');
  document.querySelectorAll('.dashboard-tools-modal').forEach((modal) => modal.remove());
  currentSocket.removeAllListeners();
  localStorage.clear();
  jest.useRealTimers();
});

test('Restore dashboard lists a burst of edits as one restore point, and Undo still steps back one edit', async () => {
  holdClock();
  jest.resetModules();
  const currentState = require('../../src/state.js').default;
  const { rememberDashboard } = require('../../src/dashboard-history.js');
  const {
    initializeDashboardTools: initialize,
    showDashboardHistory,
  } = require('../../src/dashboard-tools.js');
  const { restoreDashboard } = require('../../src/ui.js');
  const currentSocket = require('../../src/websocket.js').default;
  localStorage.clear();
  const layout = (...names) => ({
    homeAssistant: { url: 'http://server' },
    customTabs: names.map((name) => ({ id: name, name, entityIds: [] })),
  });
  const pageNames = () => currentState.CONFIG.customTabs.map((tab) => tab.name);
  const listed = () => {
    showDashboardHistory();
    const rows = [...document.querySelectorAll('.dashboard-restore-entry')].map(
      (row) => row.querySelector('.dashboard-restore-pages').textContent
    );
    document.querySelectorAll('.dashboard-tools-modal').forEach((modal) => modal.remove());
    return rows;
  };
  restoreDashboard.mockImplementation(async (restored, { activeTabId, undo = false } = {}) => {
    const next = { ...currentState.CONFIG, ...restored, activeTabId };
    rememberDashboard(currentState.CONFIG, next, { wholeLayout: true, undone: undo });
    currentState.setConfig(next);
  });
  const edit = (next) => {
    passSeconds(5);
    rememberDashboard(currentState.CONFIG, next);
    currentState.setConfig(next);
  };
  currentState.setConfig(layout('All'));
  edit(layout('All', 'Kitchen'));
  edit(layout('All', 'Kitchen', 'Bedroom'));
  edit(layout('All', 'Kitchen', 'Bedroom', 'Office'));
  document.body.innerHTML = '<button id="undo-dashboard-btn">Undo</button>';
  initialize();

  expect(listed()).toEqual(['All']);

  await document.getElementById('undo-dashboard-btn').onclick();
  expect(pageNames()).toEqual(['All', 'Kitchen', 'Bedroom']);
  expect(listed()).toEqual(['All, Kitchen, Bedroom, Office', 'All']);

  // After 30 s without a change, the next edit is a burst of its own.
  passSeconds(30);
  edit(layout('Office'));
  expect(listed()).toEqual(['All, Kitchen, Bedroom', 'All, Kitchen, Bedroom, Office', 'All']);
  currentSocket.removeAllListeners();
  localStorage.clear();
  jest.useRealTimers();
});

test('Restore dashboard does not list the layout on screen, which becomes a restore point once the dashboard is idle', () => {
  // All timers are faked here, so the 30 s wait for the dashboard to go idle can be run through.
  jest.useFakeTimers({ now: new Date('2026-10-05T10:00:00Z') });
  jest.resetModules();
  const currentState = require('../../src/state.js').default;
  const { rememberDashboard, readRestorePoints } = require('../../src/dashboard-history.js');
  const { showDashboardHistory } = require('../../src/dashboard-tools.js');
  const currentSocket = require('../../src/websocket.js').default;
  localStorage.clear();
  // The server keeps a page nobody named with an empty name; the layout on screen shows it with the
  // name in the language of the day. Both are the same layout.
  const saved = (...names) => ({
    homeAssistant: { url: 'http://server' },
    customTabs: [
      { id: 'default', name: '', entityIds: ['light.a'] },
      ...names.map((name) => ({ id: name, name, entityIds: [] })),
    ],
  });
  const onScreen = (...names) => {
    const config = saved(...names);
    config.customTabs[0] = { ...config.customTabs[0], name: 'Alle', nameIsDefault: true };
    return config;
  };
  const listed = () => {
    showDashboardHistory();
    const rows = [...document.querySelectorAll('.dashboard-restore-entry')].map(
      (row) => row.querySelector('.dashboard-restore-pages').textContent
    );
    document.querySelectorAll('.dashboard-tools-modal').forEach((modal) => modal.remove());
    return rows;
  };
  const edit = (names) => {
    rememberDashboard(currentState.CONFIG, saved(...names));
    currentState.setConfig(onScreen(...names));
  };
  try {
    const pagesOf = (entry) => entry.layout.customTabs.length;
    currentState.setConfig(onScreen('Kitchen'));
    edit(['Kitchen', 'Bedroom']);
    expect(listed()).toEqual(['Home, Kitchen']);

    // Thirty seconds later the layout the edit left is kept as the newest restore point. It is the
    // layout on screen, so its row would restore nothing; only the one before it is listed.
    jest.advanceTimersByTime(30 * 1000);
    expect(readRestorePoints(currentState.CONFIG).map(pagesOf)).toEqual([3, 2]);
    expect(listed()).toEqual(['Home, Kitchen']);

    // Edited back, the layout on screen is the newest restore point and an older one as well.
    // Neither is listed; the layout in between still is.
    edit(['Kitchen']);
    jest.advanceTimersByTime(30 * 1000);
    expect(readRestorePoints(currentState.CONFIG).map(pagesOf)).toEqual([2, 3, 2]);
    expect(listed()).toEqual(['Home, Kitchen, Bedroom']);
  } finally {
    currentSocket.removeAllListeners();
    localStorage.clear();
    jest.useRealTimers();
  }
});

test('Copy report copies through the main process and falls back to manual selection', async () => {
  jest.resetModules();
  const { initializeDashboardTools: initialize } = require('../../src/dashboard-tools.js');
  const currentSocket = require('../../src/websocket.js').default;
  const writeClipboardText = jest.fn().mockResolvedValue({ success: true });
  window.electronAPI = { writeClipboardText };
  document.body.innerHTML =
    '<button id="connection-diagnostics-btn">Diagnostics</button><div id="toast-container"></div>';
  initialize();
  document.getElementById('connection-diagnostics-btn').click();
  const modal = document.querySelector('.dashboard-tools-modal');
  const report = modal.querySelector('.diagnostics-report');
  const copy = [...modal.querySelectorAll('button')].find((b) => b.textContent === 'Copy report');

  await copy.onclick();
  expect(writeClipboardText).toHaveBeenCalledWith(report.value);
  expect(document.getElementById('toast-container').textContent).toContain('Report copied');
  expect(document.activeElement).not.toBe(report);

  writeClipboardText.mockRejectedValueOnce(new Error('Invalid clipboard text'));
  await copy.onclick();
  expect(document.activeElement).toBe(report);
  expect(document.getElementById('toast-container').textContent).toContain(
    'Select and copy the report manually.'
  );
  modal.remove();
  delete window.electronAPI;
  currentSocket.removeAllListeners();
});

test('the report leads with the connection and its recent issues, and is tall enough for all of it', () => {
  jest.resetModules();
  const {
    initializeDashboardTools: initialize,
    diagnosticsReport: report,
  } = require('../../src/dashboard-tools.js');
  const currentSocket = require('../../src/websocket.js').default;
  document.body.innerHTML = '<button id="connection-diagnostics-btn">Diagnostics</button>';
  initialize();

  // What explains a lost connection comes before the facts about this install, so it is on screen
  // when the dialog opens.
  expect(Object.keys(report())).toEqual([
    'connection',
    'recentIssues',
    'lastConnectedAt',
    'lastUpdateAt',
    'reconnects',
    'appVersion',
    'platform',
    'os',
    'homeAssistantVersion',
  ]);

  document.getElementById('connection-diagnostics-btn').click();
  const textarea = document.querySelector('.diagnostics-report');
  // Eleven lines when nothing has gone wrong: the opening brace, nine keys and the closing one.
  expect(textarea.value.split('\n')).toHaveLength(11);
  expect(textarea.rows).toBeGreaterThanOrEqual(11);
  document.querySelectorAll('.dashboard-tools-modal').forEach((modal) => modal.remove());
  currentSocket.removeAllListeners();
});
