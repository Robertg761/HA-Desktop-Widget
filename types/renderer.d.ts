declare const __APP_VERSION__: string;

interface Window {
  electronAPI?: ReturnType<typeof import('../src/preload-api.cjs').createElectronApi>;
}
