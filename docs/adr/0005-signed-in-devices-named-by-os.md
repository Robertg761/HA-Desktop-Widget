# Signed-in devices are named by their operating system only

The Cloud Sync device list (Settings > Advanced > Profile syncing) names each **signed-in device** "Windows", "macOS"
or "Linux", with the day it signed in and the day it was last used, and tags the one you are on as
"This computer". We chose this over sending the computer's own name (it often holds a person's
name, and the service has never received it) and over letting people rename each device (more to
build and store for little gain). Two computers with the same system can look alike; the dates
usually tell them apart, and for a lost computer "Sign out all other devices" works without
telling them apart at all.

## Consequences

- "Last used" is only as fine as a day: the service refreshes it at most once a day so that reads
  do not all become writes.
- Adding a name later only affects new sign-ins; existing ones keep the system name.
