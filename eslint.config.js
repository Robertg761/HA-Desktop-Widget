const js = require('@eslint/js');
const prettier = require('eslint-config-prettier');
const globals = require('globals');

module.exports = [
  // Global ignores (applied to all configs)
  {
    ignores: [
      '.claude/**',
      '.codex/**',
      '.worktrees/**',
      'node_modules/**',
      'dist/**',
      'dist-renderer/**',
      'dist-preload/**',
      'dist-panel/**',
      'coverage/**',
      'website/**',
      'promo/**',
      'vendor/**',
    ],
  },
  js.configs.recommended,
  prettier,
  // Config files (CommonJS, Node.js globals)
  {
    files: [
      'eslint.config.js',
      'jest.config.js',
      'babel.config.js',
      'scripts/*.cjs',
      'scripts/**/*.cjs',
      'src/cloud-sync-client.cjs',
      'src/main-config-store.cjs',
      'src/profile-sync-engine.cjs',
      'src/desktop-pin-ipc.cjs',
      'src/address-check.cjs',
      'src/ha-deep-links.cjs',
      'src/ha-oauth.cjs',
      'src/ha-protocol.cjs',
      'src/ipc-routes.cjs',
      'src/i18n-main.cjs',
      'src/layer-shell.cjs',
      'src/linux-startup.cjs',
      'src/login-item.cjs',
      'src/main-logging.cjs',
      'src/net-fetch.cjs',
      'src/platform.cjs',
      'src/renderer-crash-recovery.cjs',
      'src/preload-api.cjs',
      'src/usage-ping.cjs',
    ],
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'script',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'off',
    },
  },
  // Main process files (CommonJS)
  {
    files: ['main.js', 'preload.js', 'profile-sync-core.js'],
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'script',
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'off',
    },
  },
  // Test files (CommonJS, Jest)
  {
    files: ['tests/**/*.js'],
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'script',
      globals: {
        ...globals.node,
        ...globals.browser,
        ...globals.jest,
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'off',
    },
  },
  // Vite configs (ES Modules, Node.js globals)
  {
    files: ['vite.config.js', 'vite.preload.config.js', 'vite.panel.config.js'],
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'module',
      globals: {
        ...globals.node,
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'off',
    },
  },
  // QML imports plain scripts and exposes their functions without ES module exports.
  {
    files: ['omarchy-plugin/*.js'],
    languageOptions: { sourceType: 'script' },
  },
  // Cloudflare Workers (ES Modules, service-worker style globals)
  {
    files: ['services/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.serviceworker,
      },
    },
  },
  // Cloud Sync service (Cloudflare Worker, ES Modules, Web APIs only)
  {
    files: ['cloud-sync-service/src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.serviceworker,
        AbortSignal: 'readonly',
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'off',
    },
  },
  // Renderer process files (ES Modules - bundled by Vite)
  {
    files: [
      'renderer.js',
      'src/**/*.js',
      'packages/widget-renderer/src/**/*.js',
      'preview/**/*.js',
    ],
    languageOptions: {
      ecmaVersion: 2021,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        __APP_VERSION__: 'readonly',
        __BUNDLED_LOCALE_PACK_VERSIONS__: 'readonly',
        Buffer: 'readonly', // Used for base64 encoding
      },
    },
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'off',
    },
  },
];
