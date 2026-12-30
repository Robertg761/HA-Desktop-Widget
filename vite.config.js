import { defineConfig } from 'vite';
import { resolve } from 'path';
import { readFileSync } from 'fs';
import { readBundledLocalePackVersions } from './scripts/bundled-locale-pack-versions.cjs';

// Read package.json for version injection
const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf-8'));

export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production';

  return {
    // Dynamic imports preload their dependencies relative to the chunk, including under file://.
    base: './',
    build: {
      outDir: 'dist-renderer',
      emptyOutDir: true,
      rolldownOptions: {
        input: resolve(__dirname, 'renderer.js'),
        output: {
          entryFileNames: 'renderer.bundle.js',
          chunkFileNames: 'chunks/[name]-[hash].js',
          // The chunks below import each other both ways, so keep every module running in the
          // order the source imports it rather than the order the chunks load.
          strictExecutionOrder: true,
          codeSplitting: {
            // Only the modules named here go in each chunk, not everything they import
            // so dynamic entries like Settings can keep their private dependencies together.
            includeDependenciesRecursively: false,
            groups: [
              {
                debugName: 'renderer-chunks',
                name: (id) => {
                  if (id.endsWith('/src/ui.js') || id.includes('/src/ui/')) return 'device-ui';
                  if (!id.includes('node_modules')) return null;
                  if (id.includes('hls.js')) return 'vendor-hls';
                  if (id.includes('sortablejs')) return 'vendor-sortable';
                  if (id.includes('regenerate-unicode-properties')) return 'vendor-emoji';
                  return 'vendor';
                },
              },
            ],
          },
        },
      },
      target: 'chrome156', // Electron 45 Chromium version
      minify: isProduction,
      sourcemap: !isProduction,
    },
    define: {
      // Inject app version at build time
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUNDLED_LOCALE_PACK_VERSIONS__: JSON.stringify(readBundledLocalePackVersions()),
    },
    resolve: {
      alias: {
        // The climate fixture is available only in development renderer builds.
        // Production resolves it to a no-op module, so its mock entity and
        // service implementation cannot be included in shipped artifacts.
        '@dev-climate-demo': resolve(
          __dirname,
          isProduction ? 'src/dev-climate-demo.production.js' : 'development/dev-climate-demo.js'
        ),
        '@': resolve(__dirname, 'src'),
        '@hadw/renderer': resolve(__dirname, 'packages/widget-renderer/src'),
        // Node.js polyfills for browser
        events: 'events',
        // Use the lighter HLS build in renderer bundles.
        'hls.js': 'hls.js/dist/hls.light.mjs',
      },
    },
  };
});
