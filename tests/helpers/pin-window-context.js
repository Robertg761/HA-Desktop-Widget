// The main-process tests run selected functions in a VM. Load their shared window lookup too.
const vm = require('vm');
const strips = require('../../src/desktop-strips.cjs');

module.exports = function addPinWindowContext(context, source) {
  Object.assign(context, strips);
  const start = source.indexOf('function pinWindowIds()');
  const end = source.indexOf('const desktopPinContentMinBounds', start);
  vm.runInNewContext(source.slice(start, end), context);
};
