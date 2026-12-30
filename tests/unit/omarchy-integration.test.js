/** @jest-environment node */
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  APP_ID,
  getLaunchAction,
  getHyprlandSocketCandidates,
  hasIsolatedProfile,
  hasLiveHyprlandInstance,
  isGnome,
  isHyprland,
  isPortalBindingRegistered,
  hyprlandBinding,
  LEGACY_PORTAL_APP_IDS,
  legacyPortalBindingNotice,
} = require('../../src/linux-desktop.cjs');
const {
  readHyprlandMonitors,
  chooseLayerMonitor,
  clampLayerPosition,
  readHyprlandCursor,
} = require('../../src/layer-placement.cjs');
const { parseOmarchyColors, createOmarchyThemeWatcher } = require('../../src/omarchy-theme.cjs');
const {
  appArmorRestrictsUserNamespaces,
  ensureAppImageDesktopEntry,
  repairStaleAppImageLaunchers,
} = require('../../src/linux-desktop-entry.cjs');
const {
  syncLinuxAutostartExecutablePath,
  quoteDesktopExecArg,
  buildDesktopExecPrefix,
  parseDesktopExecCommand,
} = require('../../src/linux-startup.cjs');

let root;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ha-omarchy-test-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test.each([
  ['--hide', 'hide'],
  ['--toggle', 'toggle'],
  ['--show', 'show'],
])('recognizes launch action %s', (arg, expected) => {
  expect(getLaunchAction(['widget', arg])).toBe(expected);
});
test('isolated profiles cannot adopt desktop startup settings', () => {
  expect(hasIsolatedProfile(['widget', '--user-data-dir=/tmp/profile'])).toBe(true);
  expect(hasIsolatedProfile(['widget', '--user-data-dir', '/tmp/profile'])).toBe(true);
  expect(hasIsolatedProfile(['widget', '--show'])).toBe(false);
});
test('Hyprland targets remain registered without a portal-assigned trigger', () => {
  expect(isHyprland({ XDG_CURRENT_DESKTOP: 'Hyprland:KDE' })).toBe(true);
  expect(isPortalBindingRegistered({ trigger: '', requiresCompositorBinding: true })).toBe(true);
  expect(isPortalBindingRegistered({ trigger: '' })).toBe(false);
  expect(hyprlandBinding('Control+Alt+H', 'popup-toggle')).toBe(
    `hl.bind("CTRL + ALT + H", hl.dsp.global("${APP_ID}:popup-toggle"))`
  );
});
test('recognizes a GNOME session, including a prefixed one', () => {
  expect(isGnome({ XDG_CURRENT_DESKTOP: 'GNOME' })).toBe(true);
  expect(isGnome({ XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' })).toBe(true);
  expect(isGnome({ XDG_CURRENT_DESKTOP: 'KDE' })).toBe(false);
  expect(isGnome({ XDG_CURRENT_DESKTOP: 'X-Cinnamon' })).toBe(false);
  expect(isGnome({})).toBe(false);
});
describe('recognizing a Hyprland session', () => {
  const env = {
    XDG_CURRENT_DESKTOP: 'my-custom-session',
    XDG_RUNTIME_DIR: path.join(path.sep, 'run', 'user', '1000'),
    HYPRLAND_INSTANCE_SIGNATURE: 'abc123',
  };
  const liveSocket = path.join(env.XDG_RUNTIME_DIR, 'hypr', 'abc123', '.socket.sock');

  test('accepts the instance signature when its socket exists, whatever XDG_CURRENT_DESKTOP says', () => {
    // Layer-shell detection already accepts this; without it the session lost placement, drag,
    // blur control and the shortcut panel while still running as a desktop layer.
    expect(isHyprland(env, (candidate) => candidate === liveSocket)).toBe(true);
  });

  test('does not trust a signature that leaked from another session', () => {
    expect(isHyprland(env, () => false)).toBe(false);
    expect(isHyprland({ ...env, HYPRLAND_INSTANCE_SIGNATURE: '' }, () => true)).toBe(false);
    expect(isHyprland({ XDG_CURRENT_DESKTOP: 'GNOME' }, () => true)).toBe(false);
  });

  test('looks under the runtime directory first and then /tmp, as older Hyprland did', () => {
    expect(getHyprlandSocketCandidates(env)).toEqual([
      liveSocket,
      path.join('/tmp', 'hypr', 'abc123', '.socket.sock'),
    ]);
    expect(getHyprlandSocketCandidates({ ...env, XDG_RUNTIME_DIR: '' })).toEqual([
      path.join('/tmp', 'hypr', 'abc123', '.socket.sock'),
    ]);
    expect(
      hasLiveHyprlandInstance(env, (candidate) => candidate.startsWith(path.join('/tmp')))
    ).toBe(true);
  });

  test('treats a failing probe as no instance', () => {
    expect(
      isHyprland(env, () => {
        throw new Error('EACCES');
      })
    ).toBe(false);
  });
});
test.each([
  ['Control+Alt+H', 'CTRL ALT, H'],
  ['Super+Shift+Space', 'SUPER SHIFT, space'],
  ['F8', ', F8'],
  ['Control+Plus', 'CTRL, plus'],
  ['Control+,', 'CTRL, comma'],
])('generates legacy Hyprland bindings for %s', (accelerator, fields) => {
  expect(hyprlandBinding(accelerator, 'popup-toggle', APP_ID, 'hyprlang')).toBe(
    `bind = ${fields}, global, ${APP_ID}:popup-toggle`
  );
});
// The recorder writes numpad keys and Print Screen as Electron names them (num0, numadd,
// PrintScreen); Hyprland only loads a bind whose key is an XKB keysym.
test.each([
  ['Ctrl+Alt+num0', 'CTRL + ALT + KP_0', 'CTRL ALT, KP_0'],
  ['Ctrl+Alt+num7', 'CTRL + ALT + KP_7', 'CTRL ALT, KP_7'],
  ['Ctrl+Alt+numadd', 'CTRL + ALT + KP_Add', 'CTRL ALT, KP_Add'],
  ['Ctrl+Alt+numsub', 'CTRL + ALT + KP_Subtract', 'CTRL ALT, KP_Subtract'],
  ['Ctrl+Alt+nummult', 'CTRL + ALT + KP_Multiply', 'CTRL ALT, KP_Multiply'],
  ['Ctrl+Alt+numdiv', 'CTRL + ALT + KP_Divide', 'CTRL ALT, KP_Divide'],
  ['Ctrl+Alt+numdec', 'CTRL + ALT + KP_Decimal', 'CTRL ALT, KP_Decimal'],
  ['Ctrl+Alt+PrintScreen', 'CTRL + ALT + Print', 'CTRL ALT, Print'],
  ['Ctrl+Alt+-', 'CTRL + ALT + minus', 'CTRL ALT, minus'],
])('binds %s on Hyprland by its keysym', (accelerator, keys, fields) => {
  expect(hyprlandBinding(accelerator, 'popup-toggle')).toBe(
    `hl.bind("${keys}", hl.dsp.global("${APP_ID}:popup-toggle"))`
  );
  expect(hyprlandBinding(accelerator, 'popup-toggle', APP_ID, 'hyprlang')).toBe(
    `bind = ${fields}, global, ${APP_ID}:popup-toggle`
  );
});
test.each(['Control+H\nbind = , X, exec, bad', 'Control+$key', 'Control+H#comment'])(
  'refuses unsafe legacy key fields: %s',
  (accelerator) => {
    expect(hyprlandBinding(accelerator, 'popup-toggle', APP_ID, 'hyprlang')).toBe('');
  }
);
test('refuses legacy target injection', () => {
  expect(hyprlandBinding('Control+H', 'popup\nexec = bad', APP_ID, 'hyprlang')).toBe('');
});
test('names the retired portal app id and spells out its replacement', () => {
  expect(LEGACY_PORTAL_APP_IDS).toContain('ha_desktop_widget');
  expect(LEGACY_PORTAL_APP_IDS).not.toContain(APP_ID);
  const notice = legacyPortalBindingNotice({
    legacyAppId: 'ha_desktop_widget',
    id: 'popup-toggle',
    accelerator: 'Control+Shift+Z',
  });
  expect(notice).toContain('"ha_desktop_widget"');
  expect(notice).toContain(`"${APP_ID}:popup-toggle"`);
  expect(notice).toContain(`hl.bind("CTRL + SHIFT + Z", hl.dsp.global("${APP_ID}:popup-toggle"))`);
  expect(
    legacyPortalBindingNotice({ legacyAppId: 'ha_desktop_widget', id: 'popup-toggle' })
  ).not.toContain('hl.bind');
});
test('repairs a menu launcher an integration tool left pointing at a deleted AppImage', () => {
  const current = path.join(root, 'HA-Desktop-Widget-3.11.0-linux-x86_64.AppImage');
  fs.writeFileSync(current, 'app');
  const gone = path.join(root, 'HA-Desktop-Widget-3.10.0-linux-x86_64.AppImage');
  const env = { APPIMAGE: current, XDG_DATA_HOME: path.join(root, 'data') };
  const dir = path.join(env.XDG_DATA_HOME, 'applications');
  fs.mkdirSync(dir, { recursive: true });
  const stale = path.join(dir, 'ha_desktop_widget.desktop');
  fs.writeFileSync(
    stale,
    `[Desktop Entry]\nType=Application\nName=HA Desktop Widget\nTryExec=${gone}\nExec=env DESKTOPINTEGRATION=1 ${quoteDesktopExecArg(gone)} --no-sandbox %U\nX-AppImage-Version=3.9.0-beta.1\nX-AppImage-Name=HA Desktop Widget\n`
  );
  // Hand-written entries and other apps are left alone; generated canonical entries are repaired.
  const custom = path.join(dir, 'ha-desktop-widget-custom.desktop');
  const customContent = `[Desktop Entry]\nName=HA Desktop Widget\nExec="${gone}" --show\n`;
  fs.writeFileSync(custom, customContent);
  const other = path.join(dir, 'home-assistant-widget-fork.desktop');
  const otherContent = `[Desktop Entry]\nName=Other Widget\nExec="${gone}"\nX-AppImage-Version=1.0\n`;
  fs.writeFileSync(other, otherContent);
  const own = path.join(dir, `${APP_ID}.desktop`);
  const ownContent = `[Desktop Entry]\nName=HA Desktop Widget\nExec=${quoteDesktopExecArg(gone)} --show\nX-AppImage-Version=3.10.0\nX-HA-Widget-Launcher=true\n`;
  fs.writeFileSync(own, ownContent);

  expect(repairStaleAppImageLaunchers({ env })).toEqual([own, stale]);
  const repaired = fs.readFileSync(stale, 'utf8');
  expect(repaired).toContain(`\nTryExec=${current}\n`);
  expect(parseDesktopExecCommand(repaired)).toMatchObject({
    executable: current,
    suffix: ' --no-sandbox %U',
  });
  expect(repaired).toContain('\nX-AppImage-Version=3.9.0-beta.1\n');
  expect(fs.readFileSync(custom, 'utf8')).toBe(customContent);
  expect(fs.readFileSync(other, 'utf8')).toBe(otherContent);
  expect(fs.readFileSync(own, 'utf8')).toBe(
    ownContent.replace(quoteDesktopExecArg(gone), () => buildDesktopExecPrefix(current))
  );
  // A launcher that names a working installation is not adopted.
  expect(repairStaleAppImageLaunchers({ env })).toEqual([]);
  expect(repairStaleAppImageLaunchers({ env: { XDG_DATA_HOME: path.join(root, 'nope') } })).toEqual(
    []
  );
  expect(
    repairStaleAppImageLaunchers({ env: { ...env, XDG_DATA_HOME: path.join(root, 'nope') } })
  ).toEqual([]);
});
test('parses the env prefix AppImage integration tools write', () => {
  expect(
    parseDesktopExecCommand(
      'Exec=env DESKTOPINTEGRATION=1 "/opt/HA Widget.AppImage" --no-sandbox %U'
    )
  ).toEqual({
    executable: '/opt/HA Widget.AppImage',
    rawToken: 'env DESKTOPINTEGRATION=1 "/opt/HA Widget.AppImage"',
    suffix: ' --no-sandbox %U',
  });
});
test('monitor geometry accounts for scaling, rotation, and panel reservations', () => {
  const monitors = readHyprlandMonitors(() =>
    JSON.stringify([
      {
        name: 'DP-1',
        width: 3840,
        height: 2160,
        scale: 2,
        transform: 0,
        x: -1920,
        y: 0,
        reserved: [0, 30, 0, 0],
      },
      { name: 'DP-2', width: 1920, height: 1080, scale: 1, transform: 1, focused: true },
    ])
  );
  expect(monitors[0].workArea).toEqual({ x: 0, y: 30, width: 1920, height: 1050 });
  expect(monitors[1].width).toBe(1080);
  expect(monitors[1].height).toBe(1920);
  expect(chooseLayerMonitor(monitors, 'DP-1').name).toBe('DP-1');
  expect(chooseLayerMonitor(monitors, 'unplugged').name).toBe('DP-2');
  expect(clampLayerPosition({ x: 9000, y: -30 }, { width: 500, height: 600 }, monitors[0])).toEqual(
    { x: 1420, y: 30 }
  );
  expect(clampLayerPosition({ x: 50, y: 50 }, { width: 3000, height: 3000 }, monitors[0])).toEqual({
    x: 0,
    y: 30,
  });
});
test('invalid or unavailable compositor data is recoverable', async () => {
  expect(
    readHyprlandMonitors(() => {
      throw new Error('offline');
    })
  ).toEqual([]);
  expect(readHyprlandMonitors(() => 'invalid')).toEqual([]);
  expect(chooseLayerMonitor([], 'DP-1')).toBeUndefined();
  expect(await readHyprlandCursor((_a, _b, _c, done) => done(null, '{"x":-20,"y":50}'))).toEqual({
    x: -20,
    y: 50,
  });
  expect(await readHyprlandCursor((_a, _b, _c, done) => done(null, '{}'))).toBeNull();
});
const palette = 'background = "#112233"\nforeground = "#eeeeee"\naccent = "#0088ff"\n';
test('parses bounded theme data without executing TOML content', () => {
  expect(parseOmarchyColors(palette)).toMatchObject({ background: '#112233', mode: 'dark' });
  expect(parseOmarchyColors(palette + 'mode = "light"')).toMatchObject({ mode: 'light' });
  expect(parseOmarchyColors('background = "oops"')).toBeNull();
  expect(parseOmarchyColors('x'.repeat(65537))).toBeNull();
});
// Stock Omarchy 3.8 tokyo-night: no mode, selection or light_foreground keys.
const omarchy3TokyoNight = `accent = "#7aa2f7"
cursor = "#c0caf5"
foreground = "#a9b1d6"
background = "#1a1b26"
selection_foreground = "#c0caf5"
selection_background = "#33467c"

color0 = "#32344a"
color15 = "#acb0d0"
`;
// Stock Omarchy 4 flexoki-light: uppercase hex and a mode key.
const omarchy4FlexokiLight = `mode = "light"

accent = "#205EA6"
selection = "#CECDC3"
muted = "#B7B5AC"

background = "#FFFCF0"
foreground = "#100F0F"
light_foreground = "#6F6E69"
`;
test('reads the selection colour from Omarchy 3 and Omarchy 4 themes', () => {
  expect(parseOmarchyColors(omarchy3TokyoNight)).toEqual({
    background: '#1a1b26',
    foreground: '#a9b1d6',
    accent: '#7aa2f7',
    selection: '#33467c',
    border: '#a9b1d6',
    mode: 'dark',
  });
  expect(parseOmarchyColors(omarchy4FlexokiLight)).toEqual({
    background: '#fffcf0',
    foreground: '#100f0f',
    accent: '#205ea6',
    selection: '#cecdc3',
    border: '#6f6e69',
    mode: 'light',
  });
});
test('resolves theme mode in the same order as Omarchy', () => {
  // Omarchy 3 marks light themes with a light.mode file instead of a key.
  const latte3 = 'background = "#eff1f5"\nforeground = "#4c4f69"\naccent = "#1e66f5"\n';
  expect(parseOmarchyColors(latte3, { lightModeMarker: true }).mode).toBe('light');
  // An explicit key wins over the marker file.
  expect(parseOmarchyColors(`mode = "dark"\n${latte3}`, { lightModeMarker: true }).mode).toBe(
    'dark'
  );
  expect(parseOmarchyColors(`theme_type = "light"\n${palette}`).mode).toBe('light');
  // Without either, bright backgrounds are light by summed luminance, not the red channel.
  expect(parseOmarchyColors(latte3).mode).toBe('light');
  expect(parseOmarchyColors(palette.replace('#112233', '#c02020')).mode).toBe('dark');
});
test('theme watcher picks up an Omarchy 3 light.mode marker', async () => {
  const dir = path.join(root, 'config/omarchy/current/theme');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'colors.toml'), palette);
  const watcher = createOmarchyThemeWatcher({
    home: root,
    env: { XDG_STATE_HOME: path.join(root, 'state'), XDG_CONFIG_HOME: path.join(root, 'config') },
  });
  try {
    expect(watcher.get().mode).toBe('dark');
    fs.writeFileSync(path.join(dir, 'light.mode'), '');
    await new Promise((resolve) => setTimeout(resolve, 1800));
    expect(watcher.get().mode).toBe('light');
  } finally {
    watcher.stop();
  }
});
test('theme watcher follows atomic replacement and stops cleanly', async () => {
  const file = path.join(root, 'state/omarchy/current/theme/colors.toml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, palette);
  const onChange = jest.fn();
  const watcher = createOmarchyThemeWatcher({
    home: root,
    env: { XDG_STATE_HOME: path.join(root, 'state'), XDG_CONFIG_HOME: path.join(root, 'config') },
    onChange,
  });
  try {
    expect(watcher.get().accent).toBe('#0088ff');
    fs.writeFileSync(file + '.next', palette.replace('#0088ff', '#ff8800'));
    fs.renameSync(file + '.next', file);
    await new Promise((resolve) => setTimeout(resolve, 1800));
    expect(watcher.get().accent).toBe('#ff8800');
    expect(onChange).toHaveBeenCalledTimes(2);
  } finally {
    watcher.stop();
  }
});
test('AppImage launcher supplies canonical portal identity and repairs only its obsolete path', () => {
  const icon = path.join(root, 'icon.png');
  fs.writeFileSync(icon, 'icon');
  const env = {
    APPIMAGE: path.join(root, 'first.AppImage'),
    XDG_DATA_HOME: path.join(root, 'data'),
    XDG_DATA_DIRS: path.join(root, 'system'),
  };
  fs.writeFileSync(env.APPIMAGE, 'app');
  expect(ensureAppImageDesktopEntry({ env, iconPath: icon })).toBe(true);
  const file = path.join(env.XDG_DATA_HOME, 'applications', `${APP_ID}.desktop`);
  const launcher = fs.readFileSync(file, 'utf8');
  expect(launcher).toContain(' --show %U\nMimeType=x-scheme-handler/hadw;');
  fs.writeFileSync(file, launcher.replace(' %U\nMimeType=x-scheme-handler/hadw;', ''));
  expect(ensureAppImageDesktopEntry({ env, iconPath: icon })).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(launcher);
  const next = { ...env, APPIMAGE: path.join(root, 'next.AppImage') };
  expect(ensureAppImageDesktopEntry({ env: next, iconPath: icon })).toBe(false);
  fs.unlinkSync(env.APPIMAGE);
  expect(ensureAppImageDesktopEntry({ env: next, iconPath: icon })).toBe(true);
  fs.writeFileSync(file, '[Desktop Entry]\nExec=/custom/widget\n');
  expect(ensureAppImageDesktopEntry({ env, iconPath: icon })).toBe(false);
});
describe("the AppImage launcher's icon", () => {
  function setUp() {
    const env = {
      APPIMAGE: path.join(root, 'widget.AppImage'),
      XDG_DATA_HOME: path.join(root, 'data'),
      XDG_DATA_DIRS: path.join(root, 'system'),
    };
    fs.writeFileSync(env.APPIMAGE, 'app');
    const oldIcon = path.join(root, 'old-square.png');
    const newIcon = path.join(root, 'rounded.png');
    fs.writeFileSync(oldIcon, 'square artwork');
    fs.writeFileSync(newIcon, 'rounded artwork');
    const copy = path.join(env.XDG_DATA_HOME, 'icons', `${APP_ID}.png`);
    return { env, oldIcon, newIcon, copy };
  }

  // 3.x wrote the launcher with the full-bleed square; an existing launcher used to keep it.
  test('follows the running build when an older release wrote the launcher', () => {
    const { env, oldIcon, newIcon, copy } = setUp();
    expect(ensureAppImageDesktopEntry({ env, iconPath: oldIcon })).toBe(true);
    expect(fs.readFileSync(copy, 'utf8')).toBe('square artwork');

    ensureAppImageDesktopEntry({ env, iconPath: newIcon });

    expect(fs.readFileSync(copy, 'utf8')).toBe('rounded artwork');
  });

  test('is left alone when it is already current, or when the launcher is not ours', () => {
    const { env, newIcon, copy } = setUp();
    ensureAppImageDesktopEntry({ env, iconPath: newIcon });
    const copied = fs.statSync(copy).mtimeMs;
    const copyFileSync = jest.fn();
    ensureAppImageDesktopEntry({ env, iconPath: newIcon, fsModule: { ...fs, copyFileSync } });
    expect(copyFileSync).not.toHaveBeenCalled();
    expect(fs.statSync(copy).mtimeMs).toBe(copied);

    const launcher = path.join(env.XDG_DATA_HOME, 'applications', `${APP_ID}.desktop`);
    fs.writeFileSync(launcher, `[Desktop Entry]\nExec=/custom/widget\nIcon=${copy}\n`);
    fs.writeFileSync(copy, 'the user’s own picture');
    ensureAppImageDesktopEntry({ env, iconPath: newIcon });
    expect(fs.readFileSync(copy, 'utf8')).toBe('the user’s own picture');
  });
});

describe('an AppImage on a system that blocks the Chromium sandbox', () => {
  function writeLauncher({ sandboxDisabled, restriction }) {
    const env = {
      APPIMAGE: path.join(root, 'widget.AppImage'),
      XDG_DATA_HOME: path.join(root, 'data'),
      XDG_DATA_DIRS: path.join(root, 'system'),
    };
    const icon = path.join(root, 'icon.png');
    fs.writeFileSync(icon, 'png');
    const real = fs;
    const fsModule = {
      ...real,
      existsSync: (file) => real.existsSync(file),
      readFileSync: (file, ...rest) => {
        if (String(file).endsWith('apparmor_restrict_unprivileged_userns')) {
          if (restriction === undefined) throw new Error('ENOENT');
          return restriction;
        }
        return real.readFileSync(file, ...rest);
      },
    };
    expect(ensureAppImageDesktopEntry({ env, iconPath: icon, fsModule, sandboxDisabled })).toBe(
      true
    );
    return real.readFileSync(
      path.join(env.XDG_DATA_HOME, 'applications', `${APP_ID}.desktop`),
      'utf8'
    );
  }

  test('keeps --no-sandbox in the launcher it writes, since the user needed it to start', () => {
    expect(writeLauncher({ sandboxDisabled: true, restriction: '1\n' })).toContain(
      ' --no-sandbox --show %U'
    );
  });

  test('leaves the sandbox on when the app runs with it', () => {
    expect(writeLauncher({ sandboxDisabled: false, restriction: '1\n' })).not.toContain(
      '--no-sandbox'
    );
  });

  test('does not switch it off for a user who passed the flag on a system that allows the sandbox', () => {
    expect(writeLauncher({ sandboxDisabled: true, restriction: '0\n' })).not.toContain(
      '--no-sandbox'
    );
    expect(writeLauncher({ sandboxDisabled: true, restriction: undefined })).not.toContain(
      '--no-sandbox'
    );
  });

  // The launcher only keeps the flag once the AppImage has started. Before that, a double-clicked
  // AppImage exits without a window, and the README and the download page are all a user has.
  test('is explained, with a link to the guide, where a user installing it looks', () => {
    const repo = path.resolve(__dirname, '../..');
    const read = (file) => fs.readFileSync(path.join(repo, file), 'utf8');
    expect(fs.existsSync(path.join(repo, 'docs', 'linux-appimage.md'))).toBe(true);

    // Download & Install, and Troubleshooting.
    expect(read('README.md').match(/\]\(docs\/linux-appimage\.md\)/g)).toHaveLength(2);
    const guide =
      'https://github.com/Robertg761/HA-Desktop-Widget/blob/main/docs/linux-appimage.md';
    expect(read('website/download.html')).toContain(`href="${guide}"`);
  });

  describe('with a launcher that is already there', () => {
    const marker = 'X-HA-Widget-Launcher=true';

    function setUp(exec, extra = '') {
      const env = {
        APPIMAGE: path.join(root, 'widget.AppImage'),
        XDG_DATA_HOME: path.join(root, 'data'),
        XDG_DATA_DIRS: path.join(root, 'system'),
      };
      fs.writeFileSync(env.APPIMAGE, 'app');
      const icon = path.join(root, 'icon.png');
      fs.writeFileSync(icon, 'png');
      const file = path.join(env.XDG_DATA_HOME, 'applications', `${APP_ID}.desktop`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(
        file,
        `[Desktop Entry]\nType=Application\nExec=${exec(env)}\nTryExec=${env.APPIMAGE}\n${marker}\n${extra}`
      );
      const ensure = ({ sandboxDisabled = true, restriction = '1\n' } = {}) =>
        ensureAppImageDesktopEntry({
          env,
          iconPath: icon,
          sandboxDisabled,
          fsModule: {
            ...fs,
            readFileSync: (target, ...rest) => {
              if (String(target).endsWith('apparmor_restrict_unprivileged_userns')) {
                if (restriction === null) throw new Error('ENOENT');
                return restriction;
              }
              return fs.readFileSync(target, ...rest);
            },
          },
        });
      return { env, file, ensure, read: () => fs.readFileSync(file, 'utf8') };
    }

    test('adds --no-sandbox to a launcher for this AppImage that was written without it', () => {
      const { env, ensure, read } = setUp(
        (e) => `${quoteDesktopExecArg(e.APPIMAGE)} --show`,
        'Name=HA Desktop Widget\n'
      );
      expect(ensure()).toBe(true);
      expect(read()).toContain(`Exec=${quoteDesktopExecArg(env.APPIMAGE)} --no-sandbox --show\n`);
      expect(read()).toContain('Name=HA Desktop Widget\n');
      // Once it carries the flag there is nothing left to change.
      const written = read();
      expect(ensure()).toBe(false);
      expect(read()).toBe(written);
    });

    test('adds the flag to a launcher with no other arguments, and keeps the ones it has', () => {
      const bare = setUp((e) => quoteDesktopExecArg(e.APPIMAGE));
      expect(bare.ensure()).toBe(true);
      expect(bare.read()).toContain(
        `Exec=${quoteDesktopExecArg(bare.env.APPIMAGE)} --no-sandbox\n`
      );
    });

    test('repairs the path and adds the flag in one write when the launcher names a deleted AppImage', () => {
      const { env, ensure, read } = setUp(
        () => `${quoteDesktopExecArg(path.join(root, 'old.AppImage'))} --show`
      );
      expect(ensure()).toBe(true);
      expect(read()).toContain(`Exec=${quoteDesktopExecArg(env.APPIMAGE)} --no-sandbox --show\n`);
      expect(read()).toContain(`TryExec=${env.APPIMAGE}\n`);
    });

    test('still repairs only the path when the sandbox is not blocked or not switched off', () => {
      for (const options of [
        { restriction: '0\n' },
        { restriction: null },
        { sandboxDisabled: false },
      ]) {
        const { env, ensure, read } = setUp(
          () => `${quoteDesktopExecArg(path.join(root, 'old.AppImage'))} --show`
        );
        expect(ensure(options)).toBe(true);
        expect(read()).toContain(`Exec=${quoteDesktopExecArg(env.APPIMAGE)} --show\n`);
        fs.rmSync(path.join(env.XDG_DATA_HOME), { recursive: true, force: true });
      }
    });

    test('leaves a working launcher alone when the sandbox is not blocked', () => {
      for (const options of [
        { restriction: '0\n' },
        { restriction: null },
        { sandboxDisabled: false },
      ]) {
        const { env, ensure, read } = setUp((e) => `${quoteDesktopExecArg(e.APPIMAGE)} --show`);
        const before = read();
        expect(ensure(options)).toBe(false);
        expect(read()).toBe(before);
        fs.rmSync(path.join(env.XDG_DATA_HOME), { recursive: true, force: true });
      }
    });

    test('edits the Exec line, not a TryExec line listed ahead of it', () => {
      const { env, file, ensure, read } = setUp(() => '');
      // Launchers are Linux files, where a path has no backslashes. On Windows the temporary
      // folder does, and in an unquoted Exec value a backslash starts an escape; CI's is also
      // a short name with a ~ (RUNNER~1), which an unquoted command cannot hold. So this test
      // writes the folder's long name, with forward slashes (which Windows also accepts).
      const base = fs.realpathSync.native(root);
      const posix = (target) => target.split(path.sep).join('/');
      env.APPIMAGE = posix(path.join(base, path.basename(env.APPIMAGE)));
      const write = (exec) =>
        fs.writeFileSync(
          file,
          `[Desktop Entry]\nType=Application\nTryExec=${exec}\nExec=${exec} --show\n${marker}\n`
        );
      // An unquoted path is the case where the text after `Exec=` is the same on both lines.
      write(env.APPIMAGE);
      expect(ensure()).toBe(true);
      expect(read()).toContain(`\nTryExec=${env.APPIMAGE}\n`);
      expect(read()).toContain(`\nExec=${env.APPIMAGE} --no-sandbox --show\n`);

      const gone = posix(path.join(base, 'old.AppImage'));
      write(gone);
      expect(ensure()).toBe(true);
      expect(read()).toContain(`\nTryExec=${env.APPIMAGE}\n`);
      expect(read()).toContain(`\nExec=${quoteDesktopExecArg(env.APPIMAGE)} --no-sandbox --show\n`);
      expect(read()).not.toContain(gone);
    });

    test('does not edit a launcher that starts another executable, or one the user wrote', () => {
      const other = path.join(root, 'other.AppImage');
      fs.writeFileSync(other, 'app');
      const elsewhere = setUp(() => `${quoteDesktopExecArg(other)} --show`);
      const before = elsewhere.read();
      expect(elsewhere.ensure()).toBe(false);
      expect(elsewhere.read()).toBe(before);

      const own = setUp((e) => `${quoteDesktopExecArg(e.APPIMAGE)} --show`);
      fs.writeFileSync(
        own.file,
        `[Desktop Entry]\nExec=${quoteDesktopExecArg(own.env.APPIMAGE)}\n`
      );
      expect(own.ensure()).toBe(false);
      expect(own.read()).not.toContain('--no-sandbox');
    });
  });

  describe('with a menu launcher an integration tool left pointing at a deleted AppImage', () => {
    // An AppImageLauncher launcher whose update removed the AppImage it named.
    function setUpIntegration(suffix, name = 'ha_desktop_widget.desktop') {
      const env = { APPIMAGE: path.join(root, 'widget.AppImage'), XDG_DATA_HOME: root };
      fs.writeFileSync(env.APPIMAGE, 'app');
      const dir = path.join(root, 'applications');
      fs.mkdirSync(dir, { recursive: true });
      const gone = path.join(root, 'old.AppImage');
      const file = path.join(dir, name);
      fs.writeFileSync(
        file,
        `[Desktop Entry]\nName=HA Desktop Widget\nTryExec=${gone}\nExec=env DESKTOPINTEGRATION=1 ${quoteDesktopExecArg(gone)}${suffix}\nX-AppImage-Version=3.9.0\n`
      );
      const repair = ({ sandboxDisabled = true, restriction = '1\n' } = {}) =>
        repairStaleAppImageLaunchers({
          env,
          sandboxDisabled,
          fsModule: {
            ...fs,
            readFileSync: (target, ...rest) => {
              if (String(target).endsWith('apparmor_restrict_unprivileged_userns')) {
                if (restriction === null) throw new Error('ENOENT');
                return restriction;
              }
              return fs.readFileSync(target, ...rest);
            },
          },
        });
      return { env, file, repair, read: () => fs.readFileSync(file, 'utf8') };
    }

    test('adds --no-sandbox to the repaired launcher when the sandbox is blocked and switched off', () => {
      const { env, file, repair, read } = setUpIntegration(' --show %U');
      expect(repair()).toEqual([file]);
      expect(read()).toContain(
        `\nExec=${buildDesktopExecPrefix(env.APPIMAGE)} --no-sandbox --show %U\n`
      );
      expect(read()).toContain(`\nTryExec=${env.APPIMAGE}\n`);
      // Repaired launchers are skipped from then on, so the flag is not added a second time.
      expect(repair()).toEqual([]);
    });

    test('adds the flag to a launcher with no arguments, ahead of the ones it has', () => {
      const bare = setUpIntegration('');
      expect(bare.repair()).toEqual([bare.file]);
      expect(bare.read()).toContain(
        `\nExec=${buildDesktopExecPrefix(bare.env.APPIMAGE)} --no-sandbox\n`
      );
    });

    test('does not repeat a flag the launcher already has', () => {
      const { env, file, repair, read } = setUpIntegration(' --no-sandbox %U');
      expect(repair()).toEqual([file]);
      expect(read()).toContain(`\nExec=${buildDesktopExecPrefix(env.APPIMAGE)} --no-sandbox %U\n`);
      expect(read().match(/--no-sandbox/g)).toHaveLength(1);
    });

    test('repairs only the path when the sandbox is not blocked or not switched off', () => {
      for (const options of [
        { restriction: '0\n' },
        { restriction: null },
        { sandboxDisabled: false },
      ]) {
        const { env, file, repair, read } = setUpIntegration(' --show %U');
        expect(repair(options)).toEqual([file]);
        expect(read()).toContain(`\nExec=${buildDesktopExecPrefix(env.APPIMAGE)} --show %U\n`);
        fs.rmSync(path.join(root, 'applications'), { recursive: true, force: true });
      }
    });

    test('leaves a launcher that still starts a working executable alone', () => {
      const { file, repair, read } = setUpIntegration(' --show %U');
      const working = path.join(root, 'working.AppImage');
      fs.writeFileSync(working, 'app');
      const content = `[Desktop Entry]\nName=HA Desktop Widget\nExec=${quoteDesktopExecArg(working)} --show %U\nX-AppImage-Version=3.9.0\n`;
      fs.writeFileSync(file, content);
      expect(repair()).toEqual([]);
      expect(read()).toBe(content);
    });
  });

  test('reads the AppArmor restriction from /proc', () => {
    const read = (value) => ({
      readFileSync: jest.fn(() => {
        if (value === null) throw new Error('ENOENT');
        return value;
      }),
    });
    expect(appArmorRestrictsUserNamespaces(read('1\n'))).toBe(true);
    expect(appArmorRestrictsUserNamespaces(read('0\n'))).toBe(false);
    expect(appArmorRestrictsUserNamespaces(read(null))).toBe(false);
  });
});
test('an installed package supplies its desktop entry without user overrides', () => {
  const env = {
    APPIMAGE: path.join(root, 'app'),
    XDG_DATA_HOME: path.join(root, 'data'),
    // XDG lists use colons, so a Windows temporary drive path is not a valid fixture.
    XDG_DATA_DIRS: '/system-one:/system-two',
  };
  const entry = path.join('/system-two', 'applications', `${APP_ID}.desktop`);
  const fsModule = {
    existsSync: jest.fn((file) => file === entry),
    mkdirSync: jest.fn(),
    copyFileSync: jest.fn(),
    writeFileSync: jest.fn(),
  };
  expect(ensureAppImageDesktopEntry({ env, fsModule })).toBe(false);
  expect(fsModule.existsSync).toHaveBeenCalledWith(entry);
  expect(fsModule.writeFileSync).not.toHaveBeenCalled();
  expect(fsModule.copyFileSync).not.toHaveBeenCalled();
  expect(fs.existsSync(env.XDG_DATA_HOME)).toBe(false);
});
test('startup repair preserves a working installation and arguments on an obsolete one', () => {
  const old = path.join(root, 'old.AppImage');
  fs.writeFileSync(old, 'app');
  const env = { XDG_CONFIG_HOME: root };
  const pkg = { appId: APP_ID };
  const file = path.join(root, 'autostart', `${APP_ID}.desktop`);
  fs.mkdirSync(path.dirname(file));
  const content = `[Desktop Entry]\nExec=${quoteDesktopExecArg(old)} --hide\nOnlyShowIn=Hyprland;\nX-HA-Widget-Autostart=true\n`;
  fs.writeFileSync(file, content);
  const options = { pkg, env, executablePath: path.join(root, 'new.AppImage') };
  expect(syncLinuxAutostartExecutablePath(options).reason).toBe('existing-installation');
  expect(fs.readFileSync(file, 'utf8')).toBe(content);
  fs.unlinkSync(old);
  expect(syncLinuxAutostartExecutablePath(options).repaired).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toBe(
    content.replace(quoteDesktopExecArg(old), () => quoteDesktopExecArg(options.executablePath))
  );
});
test('desktop Exec escapes field codes and rejects line injection', () => {
  expect(quoteDesktopExecArg('/tmp/100% app')).toBe('"/tmp/100%% app"');
  expect(() => quoteDesktopExecArg('/tmp/app\nExec=other')).toThrow();
});

test.each(['/tmp/$app`name`', '/tmp/back\\slash', '/tmp/"quoted"', '/tmp/100% widget'])(
  'desktop Exec preserves special filename %s',
  (executable) => {
    const command = parseDesktopExecCommand(`Exec=${quoteDesktopExecArg(executable)} --hide`);
    expect(command.executable).toBe(executable);
    expect(command.suffix).toBe(' --hide');
  }
);

test('percent filenames use a fixed executable for desktop registry validation', () => {
  const prefix = buildDesktopExecPrefix('/tmp/100% widget');
  expect(prefix).toBe('/usr/bin/env "/tmp/100%% widget"');
  expect(parseDesktopExecCommand(`Exec=${prefix} --hide`)).toEqual({
    executable: '/tmp/100% widget',
    rawToken: prefix,
    suffix: ' --hide',
  });
});

test.each(['ha_desktop_widget.desktop', `${APP_ID}.desktop`])(
  'repairs generated unquoted launchers including the canonical id: %s',
  (name) => {
    const env = { APPIMAGE: path.join(root, 'current.AppImage'), XDG_DATA_HOME: root };
    const dir = path.join(root, 'applications');
    fs.mkdirSync(dir);
    const file = path.join(dir, name);
    fs.writeFileSync(
      file,
      `[Desktop Entry]\nName=HA Desktop Widget\nExec=/gone/widget.AppImage --show %U\nTryExec=/gone/widget.AppImage\nX-AppImage-Version=3.11\n`
    );
    expect(repairStaleAppImageLaunchers({ env })).toEqual([file]);
    expect(parseDesktopExecCommand(fs.readFileSync(file, 'utf8'))).toMatchObject({
      executable: env.APPIMAGE,
      suffix: ' --show %U',
    });
    expect(fs.readFileSync(file, 'utf8')).toContain(`TryExec=${env.APPIMAGE}`);
  }
);

test('repairing a generated launcher edits the Exec line when TryExec is listed first', () => {
  const env = { APPIMAGE: path.join(root, 'current.AppImage'), XDG_DATA_HOME: root };
  const dir = path.join(root, 'applications');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'ha_desktop_widget.desktop');
  fs.writeFileSync(
    file,
    `[Desktop Entry]\nName=HA Desktop Widget\nTryExec=/gone/widget.AppImage\nExec=/gone/widget.AppImage --show %U\nX-AppImage-Version=3.11\n`
  );
  expect(repairStaleAppImageLaunchers({ env })).toEqual([file]);
  const content = fs.readFileSync(file, 'utf8');
  expect(content).toContain(`\nTryExec=${env.APPIMAGE}\n`);
  expect(content).toContain(`\nExec=${quoteDesktopExecArg(env.APPIMAGE)} --show %U\n`);
  expect(content).not.toContain('/gone/');
});

test('an unwritable launcher does not prevent repairing the remaining launchers', () => {
  const env = { APPIMAGE: '/current.AppImage', XDG_DATA_HOME: root };
  const onError = jest.fn();
  const fsModule = {
    readdirSync: () => ['ha-desktop-widget-a.desktop', 'ha-desktop-widget-b.desktop'],
    readFileSync: () =>
      '[Desktop Entry]\nName=HA Desktop Widget\nExec=/gone.AppImage\nX-AppImage-Version=3.11\n',
    existsSync: () => false,
    writeFileSync: jest.fn().mockImplementationOnce(() => {
      throw new Error('read-only');
    }),
  };
  expect(repairStaleAppImageLaunchers({ env, fsModule, onError })).toEqual([
    path.join(root, 'applications/ha-desktop-widget-b.desktop'),
  ]);
  expect(onError).toHaveBeenCalledTimes(1);
});

test('repairing an owned launcher updates TryExec along with Exec', () => {
  const env = {
    APPIMAGE: path.join(root, 'current.AppImage'),
    XDG_DATA_HOME: root,
    XDG_DATA_DIRS: path.join(root, 'system'),
  };
  const dir = path.join(root, 'applications');
  fs.mkdirSync(dir);
  const file = path.join(dir, `${APP_ID}.desktop`);
  fs.writeFileSync(
    file,
    '[Desktop Entry]\nExec=/gone/widget.AppImage --show\nTryExec=/gone/widget.AppImage\nX-HA-Widget-Launcher=true\n'
  );
  expect(ensureAppImageDesktopEntry({ env })).toBe(true);
  const content = fs.readFileSync(file, 'utf8');
  expect(parseDesktopExecCommand(content)).toMatchObject({
    executable: env.APPIMAGE,
    suffix: ' --show',
  });
  expect(content).toContain(`TryExec=${env.APPIMAGE}`);
});
