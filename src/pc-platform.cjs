'use strict';

/* global process */

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { commandPermissions } = require('./companion-permissions.cjs');

const execute = promisify(execFile);
async function run(file, args) {
  const { stdout } = await execute(file, args, {
    windowsHide: true,
    timeout: 5000,
    maxBuffer: 16384,
    shell: false,
  });
  return stdout.trim();
}

function powershell(script) {
  return [
    `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; " + script],
  ];
}

const foregroundProcess = `
Add-Type -Name Foreground -Namespace Desktop -MemberDefinition '
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint id);'
[uint32]$appId = 0
[void][Desktop.Foreground]::GetWindowThreadProcessId([Desktop.Foreground]::GetForegroundWindow(), [ref]$appId)
if ($appId) { (Get-Process -Id $appId).ProcessName }`;

async function readActiveApp({ platform = process.platform, env = process.env, exec = run } = {}) {
  try {
    let name;
    if (platform === 'darwin') {
      name = await exec('/usr/bin/osascript', [
        '-l',
        'JavaScript',
        '-e',
        "ObjC.import('AppKit'); $.NSWorkspace.sharedWorkspace.frontmostApplication.localizedName.js",
      ]);
    } else if (platform === 'win32') {
      name = await exec(...powershell(foregroundProcess));
    } else if (
      platform === 'linux' &&
      env.DISPLAY &&
      !env.WAYLAND_DISPLAY &&
      env.XDG_SESSION_TYPE !== 'wayland'
    ) {
      const root = await exec('/usr/bin/xprop', ['-root', '_NET_ACTIVE_WINDOW']);
      const id = root.match(/# (0x[\da-f]+)$/i)?.[1];
      if (!id || Number(id) === 0) return null;
      const result = await exec('/usr/bin/xprop', ['-id', id, 'WM_CLASS']);
      name = result.match(/, "([^"]+)"$/)?.[1];
    }
    return name?.trim().slice(0, 128) || null;
  } catch {
    return null;
  }
}

// Send a system play key down/up pair (NX_KEYTYPE_PLAY), independent of the player.
const macPlay = `
ObjC.import('AppKit');
for (const phase of [0xa00, 0xb00]) {
  const event = $.NSEvent.otherEventWithTypeLocationModifierFlagsTimestampWindowNumberContextSubtypeData1Data2(
    14, $.NSMakePoint(0,0), phase, 0, 0, null, 8, (16 << 16) | phase, -1);
  $.CGEventPost(0, event.CGEvent);
}`;

function mediaKey(key) {
  return powershell(`Add-Type -Name Media -Namespace Desktop -MemberDefinition '
[DllImport("user32.dll")] public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);'
[Desktop.Media]::keybd_event(${key},0,1,[UIntPtr]::Zero)
[Desktop.Media]::keybd_event(${key},0,3,[UIntPtr]::Zero)`);
}

const commands = {
  linux: {
    lock_screen: ['/usr/bin/loginctl', ['lock-session']],
    sleep_computer: ['/usr/bin/systemctl', ['suspend']],
    media_play_pause: ['/usr/bin/playerctl', ['play-pause']],
    media_mute: ['/usr/bin/pactl', ['set-sink-mute', '@DEFAULT_SINK@', 'toggle']],
  },
  darwin: {
    lock_screen: [
      '/usr/bin/osascript',
      [
        '-e',
        'tell application "System Events" to keystroke "q" using {control down, command down}',
      ],
    ],
    sleep_computer: ['/usr/bin/pmset', ['sleepnow']],
    media_play_pause: ['/usr/bin/osascript', ['-l', 'JavaScript', '-e', macPlay]],
    media_mute: [
      '/usr/bin/osascript',
      ['-e', 'set volume output muted (not (output muted of (get volume settings)))'],
    ],
  },
  win32: {
    lock_screen: powershell(`Add-Type -Name Screen -Namespace Desktop -MemberDefinition '
[DllImport("user32.dll")] public static extern bool LockWorkStation();'
if (![Desktop.Screen]::LockWorkStation()) { throw 'Lock failed' }`),
    sleep_computer: powershell(`Add-Type -AssemblyName System.Windows.Forms
if (![System.Windows.Forms.Application]::SetSuspendState('Suspend',$false,$false)) { throw 'Sleep failed' }`),
    media_play_pause: mediaKey(179),
    media_mute: mediaKey(173),
  },
};

async function applyPcCommand(action, ui, log, { platform = process.platform, exec = run } = {}) {
  if (typeof action !== 'string' || !Object.hasOwn(commandPermissions, action)) {
    log.warn('Rejected unknown companion command');
    return { success: false, error: 'Unsupported main-process desktop command' };
  }
  const key = commandPermissions[action];
  if (!ui || !Object.hasOwn(ui, key) || ui[key] !== true) {
    log.warn('Denied disabled companion command', action);
    return { success: false, error: 'Desktop command disabled on this computer' };
  }
  log.info('Executing companion command', action);
  try {
    await exec(...commands[platform][action]);
    log.info('Dispatched companion command', action);
    return { success: true };
  } catch {
    log.warn('Failed companion command', action);
    return { success: false, error: 'Desktop command failed or unavailable' };
  }
}

module.exports = { applyPcCommand, readActiveApp };
