module.exports = require('fs').readFileSync(
  require('path').resolve(__dirname, '../../src/settings-content.html'),
  'utf8'
);
