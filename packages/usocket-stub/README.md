# usocket stand-in

dbus-next lists [usocket](https://www.npmjs.com/package/usocket) as an optional dependency. It only
loads it to open a D-Bus socket by Unix path or abstract name. HA Desktop Widget never does that:
every dbus-next connection in `src/` gets its address from `getNetSessionBusAddress()`, so dbus-next
opens an ordinary `net` socket.

The real usocket builds a native add-on with node-gyp, which put node-gyp, tar and their helpers
into the production dependency tree, and with them every tar advisory. This workspace package is
named `usocket` and its version (0.3.999) satisfies dbus-next's `^0.3.0` range, so npm links it
in place of the real one. It has no dependencies and throws `MODULE_NOT_FOUND` if anything loads
it, which is how dbus-next already handles a missing optional add-on.

electron-builder.yml excludes `node_modules/usocket`, so nothing of it ships.
tests/unit/electron-builder-config.test.js checks that the lock file links it here and that it
has no dependencies.

Delete this folder if dbus-next drops usocket or the app is moved to another D-Bus library.
