// For markup and accessibility checks, inspect the page as it is after first open.
module.exports = require('fs')
  .readFileSync(require('path').resolve(__dirname, '../../index.html'), 'utf8')
  .replace('<!-- settings-content -->', () => require('./settings-content'));
