# Tray quick actions are session state, not settings

The tray's **Hide Desktop Pins** and **Pause Hotkeys** are switches for a screen share or a game, so they live only in the running widget: they are never saved, synced, or part of the settings field registry, and a restart of the widget or the computer always brings pins and hotkeys back. Robert chose this (2 Dec 2026) over a saved setting, which could leave someone with invisible pins or dead hotkeys they forgot they switched off, and over a timer, which would bring pins back in the middle of a long call. Because of this, **Restart Widget** is also a sure way back to a normal widget.

## Considered options

- **Saved and synced like a setting**: survives reboots, but the state would travel to other computers through profile sync and be easy to forget.
- **Timed** (back on after, say, two hours): no setting to forget, but guesses badly for long calls and games.
- **One combined "Presenting" mode** that also hides the widget and pop-up cards: rejected for three separate tray items; pop-up cards keep opening while pins are hidden.

## Consequences

- Hidden pins have no windows; their saved places stay in the config untouched. Pinning an entity or starting Reorganize shows all pins again, so a new pin never opens hidden.
- Pausing frees every key the widget grabs (entity hotkeys and the show-widget hotkey); on Wayland the portal session is closed. A Hyprland bind lives in the compositor's own config, so its key stays taken, but the widget ignores it. Changing hotkeys in Settings ends the pause, so registration checks stay honest.
