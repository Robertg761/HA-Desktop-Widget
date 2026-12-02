# The app recovers a lost companion session by itself

Home Assistant sends nothing when the companion integration ends a desktop's **companion
session**: the integration is reloaded, the desktop is removed from its device page, or another
copy of the app takes the session with the same **desktop ID**. Show, hide and apply_profile then
stopped reaching the computer until its socket happened to drop. We decided (December 2026) that
the app finds out by itself: the integration already refuses every report, acknowledgement and
layout from a desktop it has no session for (`desktop_unavailable`, or `integration_not_loaded`
while it reloads), and the heartbeat sends a report every minute, so a refusal of that kind means
the session is gone and the app registers and subscribes again. A refused command subscription
also fails the session setup instead of counting as set up.

## Considered options

- **The integration tells the app when a session ends, and why.** Recovery would be instant and
  a duplicate desktop ID could be told apart from a reload, but it needs a new integration release
  in its own repository, and the app would still need this fallback for every integration already
  installed. It can be added later on top of this without undoing it.

## Consequences

- A computer deleted from Home Assistant's device page while the app runs comes back within about
  a minute. It already came back after every reconnect, so this is not new; to remove a computer
  for good, close or uninstall the app first. (Robert's choice over reading the integration's
  "Desktop is not registered" wording, which would tie the app to message text.)
- Two copies of the app with the same desktop ID would take the session from each other. The
  first loss is recovered at once; losses soon after a session starts wait 15 s, then a minute,
  then every half hour, with one warning in the log.
- The refusal codes are now part of the protocol the app relies on. The integration must keep
  answering a desktop without a session with `desktop_unavailable`.
