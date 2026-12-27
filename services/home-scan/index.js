import assets from './.generated/phone.json';
import { handleScanner } from './worker.js';
export { ScanPair } from './worker.js';

export default {
  fetch(request, env) {
    return handleScanner(request, env, assets);
  },
};
