/* global __dirname, Buffer, process */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');

function dockCapabilities(platform, layerMode) {
  const dockSupported = platform === 'win32' || (platform === 'linux' && layerMode === true);
  return { dockSupported, dockReason: dockSupported ? null : 'requires-windows-or-layer-shell' };
}

function dockWidth(width, available, minimum = 320) {
  return Math.min(
    available,
    Math.max(minimum, Math.min(Math.round(width), 960, Math.floor(available / 2)))
  );
}

// Start with the full monitor. Its current work area can exclude our own reservation.
// The shell clips the proposal around other AppBars (including the taskbar).
function appBarRect(display, origin, width, minimum, edge) {
  const scale = display.scaleFactor;
  const w = Math.round(dockWidth(width, display.bounds.width, minimum) * scale);
  const x = origin.x + (edge === 'right' ? Math.round(display.bounds.width * scale) - w : 0);
  return { x, y: origin.y, width: w, height: Math.round(display.bounds.height * scale) };
}

const APPBAR_CALLBACK = 0x8000 + 59;
function startAppBar(onBounds, onFailure) {
  const script = fs.readFileSync(path.join(__dirname, 'window-dock.ps1'), 'utf8');
  const executable = path.win32.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  );
  const child = spawn(
    executable,
    [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
  );
  child.on('error', onFailure);
  child.stdin.on('error', onFailure);
  child.on('exit', () => onFailure(new Error('AppBar helper exited')));
  createInterface({ input: child.stdout }).on('line', (line) => {
    const [revision, x, y, width, height] = line.split(' ').map(Number);
    if ([revision, x, y, width, height].every(Number.isInteger) && width > 0 && height > 0)
      onBounds(revision, { x, y, width, height });
  });
  return {
    send: (...parts) => child.stdin.write(parts.join(' ') + '\n'),
    close: () => child.stdin.end(),
  };
}

// ABM_REMOVE is asynchronous. Electron can still report the negotiated strip
// as unavailable. Reclaim only our adjacent strip, preserving other AppBars.
function floatingDisplays(displays, reservation) {
  if (!reservation) return displays;
  const { displayId, edge, bounds } = reservation;
  return displays.map((display) => {
    if (display.id !== displayId) return display;
    const area = display.workArea;
    const left = edge === 'left';
    const boundary = left ? area.x : area.x + area.width;
    const inner = left ? bounds.x + bounds.width : bounds.x;
    // Physical-to-logical conversion can round the two edges independently.
    if (Math.abs(boundary - inner) > 1) return display;
    const x = left ? bounds.x : area.x;
    const right = left ? area.x + area.width : bounds.x + bounds.width;
    return { ...display, workArea: { ...area, x, width: right - x } };
  });
}

function createWindowDock({ win, screen, log, onFailure, start = startAppBar }) {
  let reservation = null;
  let helper,
    target,
    revision = 0;
  let visible = win.isVisible(),
    stopped = false;
  function release() {
    revision++;
    helper?.send('ABM_REMOVE');
  }
  function reserve() {
    if (!visible || !target || stopped) return;
    if (!helper) {
      const handle = win.getNativeWindowHandle();
      const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
      const fail = (error) => {
        if (helper !== session) return;
        log.warn('Could not reserve screen space:', error.message);
        helper = null;
        session.close();
        const released = update(null);
        if (!stopped && !win.isDestroyed()) onFailure(released);
      };
      const session = start((id, rect) => {
        if (id !== revision || !target || win.isDestroyed()) return;
        const bounds = screen.screenToDipRect(null, rect);
        reservation = { displayId: target.display.id, edge: target.edge, bounds };
        const current = win.getBounds();
        if (Object.keys(bounds).some((key) => bounds[key] !== current[key])) win.setBounds(bounds);
      }, fail);
      helper = session;
      helper.send('INIT', hwnd, APPBAR_CALLBACK);
    }
    const { edge, display, width, minimum } = target;
    const { x, y } = display.bounds;
    const rect = appBarRect(display, screen.dipToScreenPoint({ x, y }), width, minimum, edge);
    helper.send(
      'ABM_NEW',
      ++revision,
      edge === 'left' ? 0 : 2,
      rect.x,
      rect.y,
      rect.width,
      rect.height
    );
  }
  function update(next) {
    if (target) release();
    if (!!target !== !!next && !win.isDestroyed()) {
      win.setMovable(!next);
    }
    if (!next && helper) {
      helper.close();
      helper = null;
    }
    target = next;
    reserve();
    if (!next) {
      const released = reservation;
      reservation = null;
      return released;
    }
  }
  function hide() {
    visible = false;
    if (target) release();
  }
  function show() {
    if (visible || stopped) return;
    visible = true;
    reserve();
  }
  function stop() {
    stopped = true;
    hide();
    helper?.close();
    helper = null;
  }
  win.on('will-resize', (event) => {
    if (target) event.preventDefault();
  });
  win.on('hide', hide);
  win.on('show', show);
  win.on('closed', stop);
  win.webContents.on('render-process-gone', hide);
  win.webContents.on('did-finish-load', () => {
    if (win.isVisible()) show();
  });
  win.hookWindowMessage(APPBAR_CALLBACK, (param) => {
    if (param.readUInt32LE() === 1 && visible && target) {
      helper?.send('ABN_POSCHANGED', ++revision);
    }
  });
  return {
    update,
    stop,
    get active() {
      return !!target;
    },
  };
}
module.exports = { floatingDisplays, dockCapabilities, dockWidth, appBarRect, createWindowDock };
