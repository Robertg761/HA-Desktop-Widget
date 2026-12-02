'use strict';

// dbus-next lists usocket as an optional dependency and requires it only to open
// a Unix socket by path or abstract name. The app never does that: every
// dbus-next connection gets its address from getNetSessionBusAddress(), which
// makes dbus-next use an ordinary net socket. The real usocket builds a native
// add-on through node-gyp, which pulls in tar and the rest of node-gyp's tree, so
// this workspace package stands in for it (see README.md). If something does
// reach it, it fails the same way a missing optional add-on would.
const error = new Error(
  'usocket is not installed in HA Desktop Widget (dbus-next uses a net socket)'
);
error.code = 'MODULE_NOT_FOUND';
throw error;
