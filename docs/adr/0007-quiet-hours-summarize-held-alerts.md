# Quiet hours hold alerts and summarize them when they end

An alert that goes off during its rule's quiet hours is held: it is recorded in recent alerts as a
held alert and shown nowhere else. When that rule's quiet hours end, one quiet hours summary says
how many alerts were held and names those still true ("Garage door is still Open"), as a system
notification and a toast; clicking it opens recent alerts at the held entries. Pop-up cards are not
opened for held alerts, then or later. A widget that was asleep or closed when quiet hours ended
shows the summary the next time it runs, until that rule's next quiet hours start; after that the
held alerts stay in the list only. Which held alerts were summarized is kept beside the list, on
this computer, so a restart never repeats a summary. There is no setting for it.

Before this, an alert in quiet hours was dropped and its condition counted as told about, so a
garage door left open at 23:30 was never mentioned at 07:00.

## Considered Options

- **Replay each held alert when quiet hours end**: every toast, notification and pop-up card at
  once, a burst at the moment quiet hours exist to protect, with cards whose camera view is hours
  old.
- **Mention only what is still true**: shortest, but a doorbell at 02:00 or a door opened and
  closed in the night would never be mentioned, and those are worth knowing in the morning.
- **A banner in the widget only**: misses everyone who does not open the widget, which is most
  people in the morning.
- **Only on time**: a computer asleep overnight wakes after quiet hours end, exactly when the
  summary is wanted.
- **Its own storage**: the recent alerts list (ADR 0004) already keeps held alerts through
  restarts, with the state each was about, so the summary reads them from there.
