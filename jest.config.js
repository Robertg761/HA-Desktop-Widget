/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'jsdom',
  testMatch: ['<rootDir>/tests/**/*.test.js'],
  setupFiles: ['<rootDir>/tests/setup-env.js'],
  collectCoverageFrom: [
    // main.js is the Electron composition root. Its security-sensitive behavior
    // lives in covered src/* helpers, while process wiring is checked separately
    // and every CI run now performs an Electron package smoke build.
    'renderer.js',
    'preload.js',
    'profile-sync-core.js',
    'src/**/*.{js,cjs}',
    'packages/widget-renderer/src/**/*.js',
  ],
  roots: ['<rootDir>'],
  // Local agent worktrees can contain duplicate packages and whole test suites.
  // Exclude them from module discovery as well as test discovery.
  modulePathIgnorePatterns: [
    '<rootDir>/.claude/',
    '<rootDir>/.codex/',
    '<rootDir>/.worktrees/',
    '<rootDir>/vendor/',
    '<rootDir>/dist/',
    '<rootDir>/dist-renderer/',
    '<rootDir>/dist-preload/',
    '<rootDir>/dist-panel/',
    '<rootDir>/coverage/',
  ],
  testPathIgnorePatterns: [
    '/node_modules/',
    '/AppData/',
    '/.vscode/',
    '/.cursor/',
    '/dist/',
    '/build/',
  ],
  transform: {
    '^.+\\.js$': 'babel-jest',
  },
  moduleNameMapper: {
    '^\\./settings-content\\.html\\?raw$': '<rootDir>/tests/helpers/settings-content.js',
    '^@dev-climate-demo$': '<rootDir>/development/dev-climate-demo.js',
    '^@hadw/renderer/(.*)$': '<rootDir>/packages/widget-renderer/src/$1',
    '\\.css$': '<rootDir>/tests/mocks/style-stub.js',
  },
  transformIgnorePatterns: ['/node_modules/(?!(sortablejs|hls.js|@babel/parser)/)'],
  coverageThreshold: {
    global: {
      statements: 60,
      branches: 50,
      functions: 60,
      lines: 60,
    },
    './preload.js': {
      statements: 100,
      branches: 100,
      functions: 100,
      lines: 100,
    },
    './src/preload-api.cjs': {
      statements: 100,
      branches: 100,
      functions: 100,
      lines: 100,
    },
    // The sync engine's rollback paths (a failed save after the sync file changed, first-enable
    // cancel and upload) only fail loudly if a test runs them; this floor keeps them run.
    // tests/unit/profile-sync-rollback.test.js covers the ones nothing else does.
    './src/profile-sync-engine.cjs': {
      statements: 83,
      branches: 72,
      functions: 90,
      lines: 84,
    },
  },
};
