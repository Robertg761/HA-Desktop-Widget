# Recent alerts stay on the computer that raised them

The bell's Alerts tab lists the newest 50 alerts from the last 7 days, kept through restarts in that
computer's localStorage (one list per Home Assistant server) and left out of profile sync. Alert
rules are evaluated by each computer on its own, so the alerts belong to the computer that raised
them: a synced list would merge two computers' copies of the same alert and send the history to
every device in Cloud Sync. Keeping it in localStorage rather than the settings file also keeps it
out of settings backups and the Undo history.

## Considered Options

- **Memory only**: simplest, but an update or restart would wipe what happened while you were away,
  which is the case the list exists for.
- **Synced with profile sync**: one history everywhere, but duplicates and a privacy cost for
  little gain, since each computer's alerts already show on that computer.
- **Home Assistant's persistent notifications**: one list for everything, but writing them would
  alert every Home Assistant client and need dismissing in Home Assistant.
