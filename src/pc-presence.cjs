'use strict';

/* global process, setInterval, clearInterval, setTimeout, clearTimeout */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { getNetSessionBusAddress } = require('./portal-global-shortcuts.cjs');

const DEFAULT_IDLE_THRESHOLD_SECONDS = 300;
const DEFAULT_POLL_INTERVAL_MS = 30 * 1000;
const MAX_IDLE_SECONDS = 8640000;
const DBUS_CALL_TIMEOUT_MS = 5000;
const PROBE_COMMAND_TIMEOUT_MS = 3000;

const DBUS_BUS_NAME = 'org.freedesktop.DBus';
const DBUS_OBJECT_PATH = '/org/freedesktop/DBus';
const DBUS_INTERFACE = 'org.freedesktop.DBus';
const DBUS_PROPERTIES_INTERFACE = 'org.freedesktop.DBus.Properties';
const FREEDESKTOP_SCREENSAVER_INTERFACE = 'org.freedesktop.ScreenSaver';
const GNOME_SCREENSAVER_INTERFACE = 'org.gnome.ScreenSaver';
const LOGIN1_BUS_NAME = 'org.freedesktop.login1';
const LOGIN1_OBJECT_PATH = '/org/freedesktop/login1';
const LOGIN1_MANAGER_INTERFACE = 'org.freedesktop.login1.Manager';
const LOGIN1_SESSION_INTERFACE = 'org.freedesktop.login1.Session';

const LINUX_POWER_SUPPLY_DIR = '/sys/class/power_supply';
const LINUX_ASOUND_DIR = '/proc/asound';
const LINUX_DEV_DIR = '/dev';
const LINUX_UVCVIDEO_DIR = '/sys/module/uvcvideo';

function clampIdleSeconds(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(MAX_IDLE_SECONDS, Math.floor(num));
}

function normalizeBatteryLevel(value) {
  if (typeof value === 'boolean' || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  if (rounded < 0 || rounded > 100) return null;
  return rounded;
}

function unwrapDbusVariant(value) {
  let inner = value;
  while (inner && typeof inner === 'object' && 'signature' in inner && 'value' in inner) {
    inner = inner.value;
  }
  return inner;
}

function rewriteDbusAddressForNetSocket(address) {
  if (typeof address !== 'string') return '';
  const trimmed = address.trim();
  if (!trimmed) return '';
  return trimmed
    .split(';')
    .map((entry) => {
      if (entry.startsWith('unix:path=')) {
        return entry.replace(/^unix:path=/, 'unix:socket=');
      }
      if (entry.startsWith('unix:abstract=')) {
        return entry.replace(/^unix:abstract=([^,]+)/, (_match, name) => {
          return `unix:socket=\u0000${name}`;
        });
      }
      return entry;
    })
    .join(';');
}

/**
 * System-bus address rewritten for Node's net.Socket so dbus-next never loads its optional
 * usocket native addon.
 */
function getNetSystemBusAddress(env = process.env) {
  const configured =
    typeof env?.DBUS_SYSTEM_BUS_ADDRESS === 'string' ? env.DBUS_SYSTEM_BUS_ADDRESS.trim() : '';
  return rewriteDbusAddressForNetSocket(configured || 'unix:path=/run/dbus/system_bus_socket');
}

function defaultExecFileAsync(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      {
        encoding: 'utf8',
        timeout: PROBE_COMMAND_TIMEOUT_MS,
        maxBuffer: 256 * 1024,
        windowsHide: true,
        ...options,
      },
      (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout || ''));
      }
    );
  });
}

/**
 * Watches Linux screen-lock signals over D-Bus without polling:
 * - Session bus: `org.freedesktop.ScreenSaver` and `org.gnome.ScreenSaver` (`ActiveChanged` /
 *   `GetActive`)
 * - System bus: `org.freedesktop.login1.Session` (`Lock`, `Unlock`, `LockedHint`)
 *
 * Keeps `locked === null` until a provider confirms a boolean lock state so the presence monitor
 * never reports `screen_locked: false` when lock state cannot be observed.
 */
function createLinuxScreenLockWatcher(options = {}) {
  const {
    env = process.env,
    platform = process.platform,
    onChange = () => {},
    callTimeoutMs = DBUS_CALL_TIMEOUT_MS,
    pid = process.pid,
    log = globalThis.console,
    getDbus: injectedGetDbus = null,
    createSessionBus = null,
    createSystemBus = null,
  } = options;

  let dbusModule = null;
  let sessionBus = null;
  let systemBus = null;
  let login1SessionPath = '';
  let locked = null;
  let closed = false;
  let started = false;

  function loadDbus() {
    if (typeof injectedGetDbus === 'function') return injectedGetDbus();
    if (!dbusModule) {
      try {
        dbusModule = require('dbus-next');
      } catch {
        return null;
      }
    }
    return dbusModule;
  }

  function setLocked(next) {
    if (closed || typeof next !== 'boolean' || next === locked) return;
    locked = next;
    try {
      onChange(locked);
    } catch (error) {
      log?.warn?.('Linux screen-lock change listener failed:', error?.message || error);
    }
  }

  function destroyBus(bus) {
    if (!bus) return;
    try {
      bus.disconnect?.();
    } catch {
      /* best-effort cleanup */
    }
    try {
      bus.connection?.stream?.destroy?.();
    } catch {
      /* best-effort cleanup */
    }
  }

  function dropSessionBus(target) {
    if (!target || sessionBus !== target) return;
    sessionBus = null;
    destroyBus(target);
  }

  function dropSystemBus(target) {
    if (!target || systemBus !== target) return;
    systemBus = null;
    login1SessionPath = '';
    destroyBus(target);
  }

  function call(targetBus, fields) {
    const dbus = loadDbus();
    if (!dbus?.Message) return Promise.reject(new Error('dbus-next is unavailable'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`${fields.member} call timed out`)),
        callTimeoutMs
      );
      timer.unref?.();
      const settle = (finish) => (value) => {
        clearTimeout(timer);
        finish(value);
      };
      try {
        targetBus.call(new dbus.Message(fields)).then(settle(resolve), settle(reject));
      } catch (error) {
        settle(reject)(error);
      }
    });
  }

  function openSessionBus() {
    if (typeof createSessionBus === 'function') return createSessionBus();
    const busAddress = getNetSessionBusAddress(env);
    if (!busAddress) return null;
    const dbus = loadDbus();
    if (!dbus?.sessionBus) return null;
    return dbus.sessionBus({ busAddress, negotiateUnixFd: false });
  }

  function openSystemBus() {
    if (typeof createSystemBus === 'function') return createSystemBus();
    const busAddress = getNetSystemBusAddress(env);
    if (!busAddress) return null;
    const dbus = loadDbus();
    // sessionBus accepts an explicit busAddress and honours unix:socket= so usocket is never loaded.
    if (!dbus?.sessionBus) return null;
    return dbus.sessionBus({ busAddress, negotiateUnixFd: false });
  }

  async function startSessionScreensaver() {
    let nextBus = null;
    try {
      nextBus = openSessionBus();
      if (!nextBus || closed) {
        destroyBus(nextBus);
        return;
      }
      sessionBus = nextBus;
      nextBus.on('error', (error) => {
        if (!closed) {
          log?.debug?.('Linux screen-lock session bus error:', error?.message || error);
        }
        dropSessionBus(nextBus);
      });
      nextBus.on('message', (message) => {
        const dbus = loadDbus();
        if (closed || sessionBus !== nextBus || !dbus || message.type !== dbus.MessageType.SIGNAL) {
          return;
        }
        if (
          (message.interface === FREEDESKTOP_SCREENSAVER_INTERFACE ||
            message.interface === GNOME_SCREENSAVER_INTERFACE) &&
          message.member === 'ActiveChanged'
        ) {
          const active = unwrapDbusVariant(message.body?.[0]);
          if (typeof active === 'boolean') setLocked(active);
        }
      });

      const matchRules = [
        `type='signal',interface='${FREEDESKTOP_SCREENSAVER_INTERFACE}',member='ActiveChanged'`,
        `type='signal',interface='${GNOME_SCREENSAVER_INTERFACE}',member='ActiveChanged'`,
      ];
      await Promise.all(
        matchRules.map((rule) =>
          call(nextBus, {
            destination: DBUS_BUS_NAME,
            path: DBUS_OBJECT_PATH,
            interface: DBUS_INTERFACE,
            member: 'AddMatch',
            signature: 's',
            body: [rule],
          })
        )
      );
      if (closed || sessionBus !== nextBus) return;

      const probes = [
        {
          destination: FREEDESKTOP_SCREENSAVER_INTERFACE,
          path: '/org/freedesktop/ScreenSaver',
          interface: FREEDESKTOP_SCREENSAVER_INTERFACE,
          member: 'GetActive',
        },
        {
          destination: FREEDESKTOP_SCREENSAVER_INTERFACE,
          path: '/ScreenSaver',
          interface: FREEDESKTOP_SCREENSAVER_INTERFACE,
          member: 'GetActive',
        },
        {
          destination: GNOME_SCREENSAVER_INTERFACE,
          path: '/org/gnome/ScreenSaver',
          interface: GNOME_SCREENSAVER_INTERFACE,
          member: 'GetActive',
        },
      ];
      for (const probe of probes) {
        if (closed || sessionBus !== nextBus) return;
        try {
          const reply = await call(nextBus, probe);
          const active = unwrapDbusVariant(reply?.body?.[0]);
          if (typeof active === 'boolean') {
            setLocked(active);
            return;
          }
        } catch {
          /* Try the next screensaver provider. */
        }
      }
    } catch (error) {
      if (!closed) {
        log?.debug?.('Linux session screensaver watcher unavailable:', error?.message || error);
      }
      dropSessionBus(nextBus);
    }
  }

  async function resolveLogin1SessionPath(targetBus) {
    if (Number.isInteger(pid) && pid > 0) {
      try {
        const reply = await call(targetBus, {
          destination: LOGIN1_BUS_NAME,
          path: LOGIN1_OBJECT_PATH,
          interface: LOGIN1_MANAGER_INTERFACE,
          member: 'GetSessionByPID',
          signature: 'u',
          body: [pid],
        });
        const found = unwrapDbusVariant(reply?.body?.[0]);
        if (typeof found === 'string' && found.startsWith('/org/freedesktop/login1/session/')) {
          return found;
        }
      } catch {
        /* Fall back to XDG_SESSION_ID / auto. */
      }
    }
    const candidates = [];
    const xdgSessionId = typeof env?.XDG_SESSION_ID === 'string' ? env.XDG_SESSION_ID.trim() : '';
    if (xdgSessionId) candidates.push(xdgSessionId);
    candidates.push('auto');
    for (const sessionId of candidates) {
      try {
        const reply = await call(targetBus, {
          destination: LOGIN1_BUS_NAME,
          path: LOGIN1_OBJECT_PATH,
          interface: LOGIN1_MANAGER_INTERFACE,
          member: 'GetSession',
          signature: 's',
          body: [sessionId],
        });
        const found = unwrapDbusVariant(reply?.body?.[0]);
        if (typeof found === 'string' && found.startsWith('/org/freedesktop/login1/session/')) {
          return found;
        }
      } catch {
        /* Try the next session lookup. */
      }
    }
    return '';
  }

  async function startLogin1Session() {
    let nextBus = null;
    try {
      nextBus = openSystemBus();
      if (!nextBus || closed) {
        destroyBus(nextBus);
        return;
      }
      systemBus = nextBus;
      nextBus.on('error', (error) => {
        if (!closed) {
          log?.debug?.('Linux screen-lock system bus error:', error?.message || error);
        }
        dropSystemBus(nextBus);
      });
      nextBus.on('message', (message) => {
        const dbus = loadDbus();
        if (
          closed ||
          systemBus !== nextBus ||
          !dbus ||
          message.type !== dbus.MessageType.SIGNAL ||
          !login1SessionPath ||
          message.path !== login1SessionPath
        ) {
          return;
        }
        if (message.interface === LOGIN1_SESSION_INTERFACE) {
          if (message.member === 'Lock') setLocked(true);
          else if (message.member === 'Unlock') setLocked(false);
        } else if (
          message.interface === DBUS_PROPERTIES_INTERFACE &&
          message.member === 'PropertiesChanged' &&
          message.body?.[0] === LOGIN1_SESSION_INTERFACE
        ) {
          const changed = message.body?.[1];
          if (changed && Object.prototype.hasOwnProperty.call(changed, 'LockedHint')) {
            const hint = unwrapDbusVariant(changed.LockedHint);
            if (typeof hint === 'boolean') setLocked(hint);
          }
        }
      });

      const sessionPath = await resolveLogin1SessionPath(nextBus);
      if (closed || systemBus !== nextBus || !sessionPath) {
        dropSystemBus(nextBus);
        return;
      }
      login1SessionPath = sessionPath;

      const matchRules = [
        `type='signal',sender='${LOGIN1_BUS_NAME}',interface='${LOGIN1_SESSION_INTERFACE}',path='${sessionPath}',member='Lock'`,
        `type='signal',sender='${LOGIN1_BUS_NAME}',interface='${LOGIN1_SESSION_INTERFACE}',path='${sessionPath}',member='Unlock'`,
        `type='signal',sender='${LOGIN1_BUS_NAME}',interface='${DBUS_PROPERTIES_INTERFACE}',path='${sessionPath}',member='PropertiesChanged'`,
      ];
      await Promise.all(
        matchRules.map((rule) =>
          call(nextBus, {
            destination: DBUS_BUS_NAME,
            path: DBUS_OBJECT_PATH,
            interface: DBUS_INTERFACE,
            member: 'AddMatch',
            signature: 's',
            body: [rule],
          })
        )
      );
      if (closed || systemBus !== nextBus) return;

      try {
        const reply = await call(nextBus, {
          destination: LOGIN1_BUS_NAME,
          path: sessionPath,
          interface: DBUS_PROPERTIES_INTERFACE,
          member: 'Get',
          signature: 'ss',
          body: [LOGIN1_SESSION_INTERFACE, 'LockedHint'],
        });
        const hint = unwrapDbusVariant(reply?.body?.[0]);
        if (typeof hint === 'boolean') setLocked(hint);
      } catch {
        /* Some older login1 sessions emit Lock/Unlock without exposing LockedHint. */
      }
    } catch (error) {
      if (!closed) {
        log?.debug?.('Linux login1 screen-lock watcher unavailable:', error?.message || error);
      }
      dropSystemBus(nextBus);
    }
  }

  async function start() {
    if (platform !== 'linux' || closed || started) return;
    started = true;
    await Promise.allSettled([startSessionScreensaver(), startLogin1Session()]);
  }

  function close() {
    closed = true;
    started = false;
    locked = null;
    dropSessionBus(sessionBus);
    dropSystemBus(systemBus);
  }

  return {
    start,
    close,
    getLocked: () => locked,
  };
}

/**
 * Parses Linux `/sys/class/power_supply/BAT*` readings.
 */
function parseLinuxBatteryReadings(readings) {
  if (!Array.isArray(readings) || !readings.length) return null;
  const levels = [];
  let sawKnownStatus = false;
  let anyCharging = false;

  for (const reading of readings) {
    const level = normalizeBatteryLevel(reading?.capacity);
    if (level !== null) levels.push(level);
    const status = typeof reading?.status === 'string' ? reading.status.trim().toLowerCase() : '';
    if (
      status === 'charging' ||
      status === 'discharging' ||
      status === 'full' ||
      status === 'not charging'
    ) {
      sawKnownStatus = true;
      if (status === 'charging') anyCharging = true;
    }
  }

  if (!levels.length && !sawKnownStatus) return null;
  const result = {};
  if (levels.length) {
    result.battery_level = Math.round(
      levels.reduce((total, value) => total + value, 0) / levels.length
    );
  }
  if (sawKnownStatus) {
    result.battery_charging = anyCharging;
  }
  return result;
}

async function probeLinuxBattery({
  fsPromises = fs.promises,
  powerSupplyDir = LINUX_POWER_SUPPLY_DIR,
} = {}) {
  let entries;
  try {
    entries = await fsPromises.readdir(powerSupplyDir);
  } catch {
    return null;
  }
  const batteryNames = entries.filter((name) => /^BAT\d*$/i.test(name)).sort();
  if (!batteryNames.length) return null;

  const readings = await Promise.all(
    batteryNames.map(async (name) => {
      const dir = path.join(powerSupplyDir, name);
      const [capacity, status] = await Promise.all([
        fsPromises.readFile(path.join(dir, 'capacity'), 'utf8').catch(() => null),
        fsPromises.readFile(path.join(dir, 'status'), 'utf8').catch(() => null),
      ]);
      return { capacity: capacity?.trim() ?? null, status: status?.trim() ?? null };
    })
  );
  return parseLinuxBatteryReadings(readings);
}

/**
 * Parses macOS `pmset -g batt` output. Returns null on desktops without an internal battery.
 */
function parseMacPmsetBattery(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  const lines = stdout.split(/\r?\n/);
  const batteryLine = lines.find((line) => /InternalBattery/i.test(line) && /\d{1,3}%/.test(line));
  if (!batteryLine) return null;
  const match = batteryLine.match(/(\d{1,3})%/);
  const level = match ? normalizeBatteryLevel(match[1]) : null;
  if (level === null) return null;

  const result = { battery_level: level };
  if (/;\s*(?:charging|finishing charge)\b/i.test(batteryLine)) {
    result.battery_charging = true;
  } else if (/;\s*(?:discharging|charged|not charging)\b/i.test(batteryLine)) {
    result.battery_charging = false;
  }
  return result;
}

/**
 * Parses Windows `Win32_Battery` JSON output from PowerShell. Returns null when no battery exists.
 */
function parseWindowsBattery(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  const items = (Array.isArray(parsed) ? parsed : [parsed]).filter(
    (entry) => entry && typeof entry === 'object'
  );
  if (!items.length) return null;

  const levels = [];
  let sawKnownStatus = false;
  let anyCharging = false;
  const definiteCharging = new Set([6, 7, 8, 9]);
  const definiteNotCharging = new Set([1, 3, 4, 5, 11]);

  for (const item of items) {
    const level = normalizeBatteryLevel(item.EstimatedChargeRemaining);
    if (level !== null) levels.push(level);
    const status = Number(item.BatteryStatus);
    if (definiteCharging.has(status)) {
      sawKnownStatus = true;
      anyCharging = true;
    } else if (status === 2) {
      // BatteryStatus 2 means AC power is connected; treat < 100% as actively charging.
      sawKnownStatus = true;
      if (level !== null && level < 100) anyCharging = true;
    } else if (definiteNotCharging.has(status)) {
      sawKnownStatus = true;
    }
  }

  if (!levels.length && !sawKnownStatus) return null;
  const result = {};
  if (levels.length) {
    result.battery_level = Math.round(
      levels.reduce((total, value) => total + value, 0) / levels.length
    );
  }
  if (sawKnownStatus) {
    result.battery_charging = anyCharging;
  }
  return result;
}

async function probeBattery({
  platform = process.platform,
  fsPromises = fs.promises,
  execFileAsync = defaultExecFileAsync,
  powerSupplyDir = LINUX_POWER_SUPPLY_DIR,
} = {}) {
  try {
    if (platform === 'linux') {
      return await probeLinuxBattery({ fsPromises, powerSupplyDir });
    }
    if (platform === 'darwin') {
      const stdout = await execFileAsync('pmset', ['-g', 'batt']);
      return parseMacPmsetBattery(stdout);
    }
    if (platform === 'win32') {
      const stdout = await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance -ClassName Win32_Battery | Select-Object -Property EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress',
      ]);
      return parseWindowsBattery(stdout);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Lightweight, child-process-free Linux probe for active microphone and webcam capture:
 * - Microphone: inspects `/proc/asound/card*\/pcm*c/sub*\/status` for `state: RUNNING`.
 * - Camera: checks `/dev/video*` presence and `/sys/module/uvcvideo/refcnt` (minus dependent module
 *   holders) so non-UVC / absent cameras are omitted rather than misreported as inactive.
 */
async function probeLinuxMediaDevices({
  fsPromises = fs.promises,
  asoundDir = LINUX_ASOUND_DIR,
  devDir = LINUX_DEV_DIR,
  uvcvideoDir = LINUX_UVCVIDEO_DIR,
} = {}) {
  const result = {};

  // Microphone capture streams via ALSA procfs (also reflects PipeWire/PulseAudio capture).
  try {
    const asoundEntries = await fsPromises.readdir(asoundDir);
    const cards = asoundEntries.filter((name) => /^card\d+$/i.test(name));
    let captureSubstreams = 0;
    let micRunning = false;

    for (const card of cards) {
      const cardDir = path.join(asoundDir, card);
      let pcms;
      try {
        pcms = await fsPromises.readdir(cardDir);
      } catch {
        continue;
      }
      const capturePcms = pcms.filter((name) => /^pcm\d+c$/i.test(name));
      for (const pcm of capturePcms) {
        const pcmDir = path.join(cardDir, pcm);
        let subs;
        try {
          subs = await fsPromises.readdir(pcmDir);
        } catch {
          continue;
        }
        const subDirs = subs.filter((name) => /^sub\d+$/i.test(name));
        for (const sub of subDirs) {
          let status;
          try {
            status = await fsPromises.readFile(path.join(pcmDir, sub, 'status'), 'utf8');
          } catch {
            continue;
          }
          captureSubstreams += 1;
          if (/\bstate:\s*RUNNING\b/i.test(status)) {
            micRunning = true;
          }
        }
      }
    }
    if (captureSubstreams > 0) {
      result.mic_active = micRunning;
    }
  } catch {
    /* Omit mic_active when /proc/asound is unavailable. */
  }

  // Camera activity via uvcvideo kernel module refcount when /dev/video* devices exist.
  try {
    const devEntries = await fsPromises.readdir(devDir);
    const hasVideoDevice = devEntries.some((name) => /^video\d+$/i.test(name));
    if (hasVideoDevice) {
      const rawRefcnt = await fsPromises.readFile(path.join(uvcvideoDir, 'refcnt'), 'utf8');
      const refcnt = Number.parseInt(rawRefcnt.trim(), 10);
      if (Number.isInteger(refcnt) && refcnt >= 0) {
        let holderCount = 0;
        try {
          const holders = await fsPromises.readdir(path.join(uvcvideoDir, 'holders'));
          holderCount = holders.length;
        } catch {
          holderCount = 0;
        }
        result.camera_active = refcnt > holderCount;
      }
    }
  } catch {
    /* Omit camera_active when no UVC camera refcount can be observed. */
  }

  return result;
}

function parseWindowsMediaDevices(stdout) {
  if (typeof stdout !== 'string' || !stdout.trim()) return {};
  let parsed;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return {};
  }
  const result = {};
  if (typeof parsed?.mic_active === 'boolean') result.mic_active = parsed.mic_active;
  if (typeof parsed?.camera_active === 'boolean') result.camera_active = parsed.camera_active;
  return result;
}

const WINDOWS_MEDIA_PROBE_SCRIPT = [
  'function Test-Cap($name) {',
  '  $root = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\$name";',
  '  if (-not (Test-Path $root)) { return $null }',
  '  $active = $false;',
  '  Get-ChildItem $root -Recurse -ErrorAction SilentlyContinue | ForEach-Object {',
  '    $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue;',
  '    if ($p -and $p.LastUsedTimeStart -gt 0 -and $p.LastUsedTimeStop -eq 0) { $active = $true }',
  '  };',
  '  return $active',
  '}',
  '@{ mic_active = Test-Cap "microphone"; camera_active = Test-Cap "webcam" } | ConvertTo-Json -Compress',
].join(' ');

async function probeMediaDevices({
  platform = process.platform,
  fsPromises = fs.promises,
  execFileAsync = defaultExecFileAsync,
} = {}) {
  try {
    if (platform === 'linux') {
      return await probeLinuxMediaDevices({ fsPromises });
    }
    if (platform === 'win32') {
      const stdout = await execFileAsync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        WINDOWS_MEDIA_PROBE_SCRIPT,
      ]);
      return parseWindowsMediaDevices(stdout);
    }
  } catch {
    return {};
  }
  // macOS provides no lightweight, non-intrusive shell-free mic/camera probe; omit safely.
  return {};
}

/**
 * Tracks lightweight desktop presence signals via Electron's `powerMonitor`
 * (screen lock/unlock, active/idle, battery/AC, suspend/resume), optional D-Bus screen-lock
 * signals on Linux, cross-platform battery level/charging probes, and opt-in microphone/camera
 * activity probes.
 *
 * Strictly opt-in: attaches zero listeners and runs no timers or probes while disabled.
 *
 * Electron sends `lock-screen` and `unlock-screen` on macOS and Windows only. On Linux, lock
 * state is watched via D-Bus (`org.freedesktop.ScreenSaver`, `org.gnome.ScreenSaver`, or
 * `org.freedesktop.login1`) when available; if no provider confirms lock state, `screen_locked` is
 * omitted rather than falsely reporting `false`.
 */
const LOCK_EVENT_PLATFORMS = new Set(['darwin', 'win32']);

function createPcPresenceMonitor({
  powerMonitor,
  onChange = null,
  idleThresholdSeconds = DEFAULT_IDLE_THRESHOLD_SECONDS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  platform = process.platform,
  env = process.env,
  screenLockWatcher = null,
  createScreenLockWatcher = null,
  batteryProbe = null,
  mediaDevicesProbe = null,
  log = globalThis.console,
} = {}) {
  const usesPowerMonitorLockEvents = LOCK_EVENT_PLATFORMS.has(platform);
  const matchesHostPlatform = platform === process.platform;
  const threshold = Math.max(
    10,
    Math.floor(Number(idleThresholdSeconds) || DEFAULT_IDLE_THRESHOLD_SECONDS)
  );
  const intervalMs = Math.max(5000, Math.floor(Number(pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS));

  let enabled = false;
  let mediaDevicesEnabled = false;
  // macOS/Windows start unlocked via Electron powerMonitor; Linux stays unknown (null) until a
  // D-Bus provider confirms it.
  let screenLocked = usesPowerMonitorLockEvents ? false : null;
  let suspended = false;
  let idleSeconds = 0;
  let onBattery = null;
  let batteryLevel = null;
  let batteryCharging = null;
  let micActive = null;
  let cameraActive = null;
  let lastUserActive = true;
  let pollTimer = null;
  let activeLockWatcher = null;
  let probeInFlight = false;
  let reprobeRequested = false;
  let probeGeneration = 0;

  const effectiveBatteryProbe =
    typeof batteryProbe === 'function'
      ? batteryProbe
      : matchesHostPlatform
        ? () => probeBattery({ platform })
        : null;
  const effectiveMediaDevicesProbe =
    typeof mediaDevicesProbe === 'function'
      ? mediaDevicesProbe
      : matchesHostPlatform
        ? () => probeMediaDevices({ platform })
        : null;

  const readIdleSeconds = () => {
    try {
      if (typeof powerMonitor?.getSystemIdleTime === 'function') {
        return clampIdleSeconds(powerMonitor.getSystemIdleTime());
      }
    } catch (error) {
      log?.debug?.('Failed to read system idle time:', error?.message || error);
    }
    return idleSeconds;
  };

  const readOnBattery = () => {
    try {
      if (typeof powerMonitor?.isOnBatteryPower === 'function') {
        return Boolean(powerMonitor.isOnBatteryPower());
      }
    } catch (error) {
      log?.debug?.('Failed to read battery power status:', error?.message || error);
    }
    return onBattery;
  };

  const computeUserActive = (currentIdle) =>
    screenLocked !== true && !suspended && currentIdle < threshold;

  const buildSnapshot = () => {
    if (!enabled) return null;
    const currentIdle = readIdleSeconds();
    idleSeconds = currentIdle;
    const userActive = computeUserActive(currentIdle);
    lastUserActive = userActive;
    const snapshot = {
      user_active: userActive,
      idle_seconds: currentIdle,
      suspended,
    };
    if (typeof screenLocked === 'boolean') {
      snapshot.screen_locked = screenLocked;
    }
    if (typeof onBattery === 'boolean') {
      snapshot.on_battery = onBattery;
    }
    if (Number.isInteger(batteryLevel) && batteryLevel >= 0 && batteryLevel <= 100) {
      snapshot.battery_level = batteryLevel;
    }
    if (typeof batteryCharging === 'boolean') {
      snapshot.battery_charging = batteryCharging;
    }
    if (mediaDevicesEnabled) {
      if (typeof micActive === 'boolean') {
        snapshot.mic_active = micActive;
      }
      if (typeof cameraActive === 'boolean') {
        snapshot.camera_active = cameraActive;
      }
    }
    return snapshot;
  };

  const emitChange = () => {
    if (!enabled || typeof onChange !== 'function') return;
    try {
      onChange(buildSnapshot());
    } catch (error) {
      log?.warn?.('PC presence change listener failed:', error?.message || error);
    }
  };

  const handleLockChange = (nextLocked) => {
    if (!enabled || typeof nextLocked !== 'boolean') return;
    if (nextLocked === screenLocked) return;
    screenLocked = nextLocked;
    emitChange();
  };

  const handleLockScreen = () => {
    screenLocked = true;
    emitChange();
  };
  const handleUnlockScreen = () => {
    screenLocked = false;
    emitChange();
  };
  const handleSuspend = () => {
    suspended = true;
    probeGeneration += 1;
    emitChange();
  };
  const handleResume = () => {
    suspended = false;
    emitChange();
    void pollSensors();
  };
  const handleOnBattery = () => {
    onBattery = true;
    emitChange();
    void pollSensors();
  };
  const handleOnAc = () => {
    onBattery = false;
    emitChange();
    void pollSensors();
  };

  const events = [
    ...(usesPowerMonitorLockEvents
      ? [
          ['lock-screen', handleLockScreen],
          ['unlock-screen', handleUnlockScreen],
        ]
      : []),
    ['suspend', handleSuspend],
    ['resume', handleResume],
    ['on-battery', handleOnBattery],
    ['on-ac', handleOnAc],
  ];

  async function pollSensors() {
    if (!enabled || suspended) return;
    if (probeInFlight) {
      reprobeRequested = true;
      return;
    }
    const shouldProbeBattery = typeof effectiveBatteryProbe === 'function';
    const shouldProbeMedia =
      mediaDevicesEnabled && typeof effectiveMediaDevicesProbe === 'function';
    if (!shouldProbeBattery && !shouldProbeMedia) return;

    probeInFlight = true;
    reprobeRequested = false;
    const generation = probeGeneration;
    try {
      const [batteryResult, mediaResult] = await Promise.all([
        shouldProbeBattery
          ? Promise.resolve()
              .then(() => effectiveBatteryProbe())
              .catch(() => null)
          : null,
        shouldProbeMedia
          ? Promise.resolve()
              .then(() => effectiveMediaDevicesProbe())
              .catch(() => null)
          : null,
      ]);
      if (!enabled || generation !== probeGeneration) return;

      let changed = false;
      if (shouldProbeBattery) {
        const nextLevel = normalizeBatteryLevel(batteryResult?.battery_level);
        const nextCharging =
          typeof batteryResult?.battery_charging === 'boolean'
            ? batteryResult.battery_charging
            : null;
        if (nextLevel !== batteryLevel || nextCharging !== batteryCharging) {
          batteryLevel = nextLevel;
          batteryCharging = nextCharging;
          changed = true;
        }
      }
      if (shouldProbeMedia && mediaDevicesEnabled) {
        const nextMic =
          typeof mediaResult?.mic_active === 'boolean' ? mediaResult.mic_active : null;
        const nextCamera =
          typeof mediaResult?.camera_active === 'boolean' ? mediaResult.camera_active : null;
        if (nextMic !== micActive || nextCamera !== cameraActive) {
          micActive = nextMic;
          cameraActive = nextCamera;
          changed = true;
        }
      }
      if (changed) emitChange();
    } finally {
      probeInFlight = false;
      // A new session may have queued its first sample behind the old one.
      if (reprobeRequested && enabled && !suspended) {
        reprobeRequested = false;
        void pollSensors();
      }
    }
  }

  const pollIdle = () => {
    if (!enabled) return;
    const previousActive = lastUserActive;
    const currentIdle = readIdleSeconds();
    idleSeconds = currentIdle;
    const currentActive = computeUserActive(currentIdle);
    if (currentActive !== previousActive) {
      lastUserActive = currentActive;
      emitChange();
    }
    void pollSensors();
  };

  const startLockWatcher = () => {
    if (usesPowerMonitorLockEvents) return;
    if (screenLockWatcher) {
      activeLockWatcher = screenLockWatcher;
    } else if (typeof createScreenLockWatcher === 'function') {
      activeLockWatcher = createScreenLockWatcher({ onChange: handleLockChange });
    } else if (platform === 'linux' && matchesHostPlatform) {
      activeLockWatcher = createLinuxScreenLockWatcher({
        env,
        platform,
        onChange: handleLockChange,
        log,
      });
    }
    if (activeLockWatcher && typeof activeLockWatcher.start === 'function') {
      void Promise.resolve(activeLockWatcher.start(handleLockChange)).catch((error) => {
        if (enabled) {
          log?.debug?.('Screen-lock watcher failed to start:', error?.message || error);
        }
      });
    }
  };

  const stopLockWatcher = () => {
    if (!activeLockWatcher) return;
    const watcher = activeLockWatcher;
    activeLockWatcher = null;
    try {
      watcher.close?.();
    } catch {
      /* Ignore lock watcher cleanup failures. */
    }
  };

  const attach = () => {
    probeGeneration += 1;
    screenLocked = usesPowerMonitorLockEvents ? false : null;
    if (powerMonitor && typeof powerMonitor.on === 'function') {
      events.forEach(([name, handler]) => {
        try {
          powerMonitor.on(name, handler);
        } catch (error) {
          log?.warn?.(`Could not subscribe to powerMonitor ${name}:`, error?.message || error);
        }
      });
    }
    onBattery = readOnBattery();
    idleSeconds = readIdleSeconds();
    lastUserActive = computeUserActive(idleSeconds);
    startLockWatcher();
    void pollSensors();
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(pollIdle, intervalMs);
    pollTimer.unref?.();
  };

  const detach = () => {
    suspended = false;
    probeGeneration += 1;
    reprobeRequested = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    stopLockWatcher();
    if (powerMonitor && typeof powerMonitor.removeListener === 'function') {
      events.forEach(([name, handler]) => {
        try {
          powerMonitor.removeListener(name, handler);
        } catch {
          /* Ignore listener cleanup failures. */
        }
      });
    }
    screenLocked = usesPowerMonitorLockEvents ? false : null;
    batteryLevel = null;
    batteryCharging = null;
    micActive = null;
    cameraActive = null;
  };

  return {
    isEnabled: () => enabled,
    isMediaDevicesEnabled: () => mediaDevicesEnabled,
    setEnabled(nextEnabled) {
      const target = nextEnabled === true;
      if (target === enabled) return false;
      enabled = target;
      if (enabled) {
        attach();
      } else {
        detach();
      }
      return true;
    },
    setMediaDevicesEnabled(nextEnabled) {
      const target = nextEnabled === true;
      if (target === mediaDevicesEnabled) return false;
      mediaDevicesEnabled = target;
      if (!mediaDevicesEnabled) {
        micActive = null;
        cameraActive = null;
      } else if (enabled) {
        void pollSensors();
      }
      return true;
    },
    getSnapshot: buildSnapshot,
    pollIdle,
    pollSensors,
    dispose() {
      enabled = false;
      mediaDevicesEnabled = false;
      detach();
    },
  };
}

module.exports = {
  DEFAULT_IDLE_THRESHOLD_SECONDS,
  DEFAULT_POLL_INTERVAL_MS,
  createLinuxScreenLockWatcher,
  createPcPresenceMonitor,
  getNetSystemBusAddress,
  parseLinuxBatteryReadings,
  parseMacPmsetBattery,
  parseWindowsBattery,
  parseWindowsMediaDevices,
  probeBattery,
  probeLinuxBattery,
  probeLinuxMediaDevices,
  probeMediaDevices,
};
