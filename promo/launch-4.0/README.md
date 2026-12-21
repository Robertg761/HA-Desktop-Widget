# Capture rig

Drives the real app for pictures and video. The unpacked app (`electron .`) runs against a mock
Home Assistant on a virtual clock, so every frame is captured at an exact step and nothing in the
widget is redrawn or mocked up.

The rig was built for the 4.0 launch video. The video's own pipeline (the shot scripts, the
compositor and the synthesized score) was removed once the video was finished and is in the
repository's history. The rig stays because `promo/website-shots` uses it for the pictures and the
demo video on the website; see `promo/website-shots/README.md` for how to run a capture.

## What is here

- `rig/session.cjs` starts the app (at 3x device scale unless told otherwise) against
  `rig/mock-ha.cjs`, a copy of `scripts/visual-snapshots/mock-home-assistant.cjs` that also applies
  service calls to its states (lights, scenes, locks, covers, climate, media, alarm, vacuum) and
  serves camera and artwork images.
- `rig/world.cjs` is the demo home.
- `rig/vt.js` is injected into the renderer and puts `requestAnimationFrame`, timers,
  `performance.now`, `Date`, `Math.random` and every CSS/Web animation on a virtual clock, so each
  frame is captured at an exact 1/60 s step with alpha (the frosted window is translucent).
- `shots/common.cjs` starts a session on the demo home and brings it to a settled state (`begin`),
  with helpers to change entity states on the mock and to find a tile.
- `assets/make-assets.py` makes the demo home's images.

## Assets

```sh
python3 promo/launch-4.0/assets/make-assets.py   # album art and the porch camera's frames
```

Needs Python 3 with `numpy` and `pillow`, and the DejaVu Sans Mono Bold font. The porch photo is
downloaded to `assets/porch.jpg` the first time, when it is not already there. The images are
generated, not tracked.

## Notes

- `shots/common.cjs` keeps the app's `software-rendering` class off. On a CPU-only capture machine
  the app holds holiday art still to save power; captures show it as it runs on a GPU.
- Linux, Node 22, `xvfb`, and `gnome-keyring` with `dbus-x11`, so the app finds a Secret Service
  and shows no keyring warning. The rig passes Electron `--no-sandbox`.

The porch camera image is derived from a CC0 photo on Wikimedia Commons
("137 Marshall Avenue, Perry Hilltop, 2025-04-26, porch and front door.jpg").
