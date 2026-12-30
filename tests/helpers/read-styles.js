const fs = require('fs');
const path = require('path');

/** Read local CSS imports in cascade order for source checks and jsdom style elements. */
function readStyles(file = path.resolve(__dirname, '../../styles.css')) {
  return fs
    .readFileSync(file, 'utf8')
    .replace(/^@import ['"](.+?)['"];$/gm, (_, relative) =>
      readStyles(path.resolve(path.dirname(file), relative))
    );
}

module.exports = { readStyles };
