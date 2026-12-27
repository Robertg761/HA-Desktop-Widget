// Optional setup for a source checkout. The packaged widget has its own
// opt-in installer and never invokes pip.
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { enginePath } = require('../../src/home-scan/engine.cjs');

const win = process.platform === 'win32';
const install = (cmd, args) => execFileSync(cmd, args, { stdio: 'inherit' });
const interpreter = process.env.PYTHON || (win ? 'py' : 'python3');
const env = path.dirname(path.dirname(enginePath));
install(interpreter, [...(win && interpreter === 'py' ? ['-3'] : []), '-m', 'venv', env]);
install(enginePath, [
  '-I',
  '-m',
  'pip',
  'install',
  '--disable-pip-version-check',
  '--only-binary=:all:',
  '-r',
  path.join(__dirname, 'requirements.txt'),
]);
install(enginePath, [
  '-I',
  '-c',
  'import pycolmap, numpy; print("3D Home ready, COLMAP", pycolmap.__version__)',
]);
console.log('Local interpreter for HADW_SCAN_PYTHON', enginePath);
