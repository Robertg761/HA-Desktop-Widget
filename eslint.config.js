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
      'tests/e2e/*.cjs',
      'scripts/**/*.cjs',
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
  // CommonJS modules in src run in the main process, the preload, the renderer or several of
  // them, so none is given an environment's globals: each names the ones it uses in a
  // /* global */ comment. That keeps a Node-only global out of a module the renderer loads too.
  {
    files: ['src/**/*.cjs'],
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'off',
    },
  },
  // Main process files (CommonJS)
  {
    files: ['main.js', 'src/main/*.cjs', 'preload.js', 'profile-sync-core.js'],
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
