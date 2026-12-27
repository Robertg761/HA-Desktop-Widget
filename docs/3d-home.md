# 3D Home prototype

Build a floor plan from your Home Assistant areas, draw a room or measure it with a phone. Switch between the plan and a 3D cutaway to place devices, check readings and follow alerts across floors. The model lives on this computer. Editing the plan leaves your Home Assistant configuration unchanged.

## Set up your home

1. Open the cube in the widget header or search for **3D Home** in the command palette. The widget uses your current Home Assistant connection. If you are offline, saved rooms and positions remain editable. **Retry** reconnects and **Open Settings** opens sign-in settings.
2. Choose **Build from areas** to select rooms by floor and create a starter map. The widget skips rooms already on your map. Previously skipped areas start unchecked. Suggested markers and live readings work immediately. Each new room is marked **Unmeasured**. Its shape is a placeholder and it has no reported area. **Measure room** lets you enter width, depth and height or rescan the room while keeping device links.
3. To work one room at a time, use **Room checklist**. Search by room or floor and choose **Start**, **Skip** or **Resume**. Without registered areas you can name rooms yourself. Choose **New floor** to create a local floor. Rename or remove unused local floors under **Manage home**.
4. Choose **Save room** to commit geometry. In **Place devices**, check your markers and choose **Save layout**. Add rooms as you go. Each floor has its own plan.

## Choose a capture method

- **Draw room** opens an editable plan. Start with a rectangle, L or U, enter individual corners or trace a scaled image. No camera or download is required.
- **Scan with phone → Corners only** needs a rear camera and motion access. It sends the marked outline without recording a clip or installing a matcher. **Import outline** reads a file downloaded from the phone. It also works offline.
- **Start recording** on the phone lets you combine corner marks with a video walkthrough. Marked clips can be reviewed without installing the matcher.
- **Import video** and phone clips without usable marks need the optional local matcher. The widget checks the clip before offering **Install video matching**. You can also install it under **Manage home**. Check the download size and keep the import screen open to resume with that clip. You can cancel an installation. After installation, imported videos work offline.

The installer downloads about 43–68 MB from GitHub and the Python Package Index. It verifies all three files against sizes and SHA-256 hashes shipped with the app, tests the libraries, and installs an isolated runtime under the widget profile. It does not require a system Python installation, administrator privileges, a phone app or a phone certificate. No home data accompanies these downloads.

The [download manifest](../src/home-scan/runtime.json) lists each platform's Python Build Standalone, NumPy and PyCOLMAP packages. The files are downloaded only when requested. The runtime keeps the notices included in the archives.

The automatic installation targets Apple silicon on macOS 14 or newer, Intel Macs on macOS 13 or newer, Windows x64, Windows 11 on Arm with x64 emulation, and x64 Linux with glibc 2.28 or newer. It also requires the system tar utility and compatible native libraries. If unavailable, draw or mark corners on the phone. Developer builds and other platforms can use a compatible local interpreter via an absolute `HADW_SCAN_PYTHON` path.

## Run the demo without Home Assistant

From a checkout with Node.js 22.18 or later and npm, run the following commands. Skip `npm ci` if dependencies are already installed.

```sh
npm ci
npm run dev:3d
```

The [macOS shortcut](../scripts/home-scan/launch.command) also builds and launches the demo from Finder. This is an interactive demo and opens an app window. Headless verification is described below.

- The demo keeps a separate profile with two floors, three rooms, a simulated thermostat, lights, window blinds, door and window contacts, a motion sensor, a fan, a thermometer, and an outlet with no area. It never connects to Home Assistant.
- Choose **Build from areas → Build map** to get three rooms on two floors, or draw or scan **Demo room** and select **Place automatically** under **Place devices**. Link the blinds to the window. Add the unassigned outlet, save the layout, toggle the lamp and choose **Simulate activity** to change motion, contacts and temperature. Choose it again to return the sensors to normal. Select the office to try another floor.
- Developers can optionally run `npm run setup:3d` with Python and `venv` to install compatible wheels in `node_modules/.cache/home-scan`. Set `PYTHON` to choose an interpreter. A fresh `npm ci` removes this development environment. It does not remove the private runtime in the widget profile.

## Try a video first

If a fixture is installed in this checkout, **Try sample video** processes a synthetic 5 × 4 m room with the same decoder and matcher as a real upload. There are no saved camera poses or preset dimensions. Keep the sample lens height at 1.5 m and check the estimate against 20 m². This controlled example is designed to have many trackable details.

To use your own recording, choose **Import video** and select an H.264 MP4 or a supported WebM or MOV file (2–120 seconds, up to 512 MB). A file's extension alone doesn't guarantee that the desktop can decode it. If a phone records unsupported HEVC video, try a compatible H.264 export. Use a continuous take with the same lens and zoom. A slow walk works better than a pan from a single spot.

The widget samples up to 180 frames, then uses CPU SIFT feature matching and structure from motion to solve camera positions and scene points. The orange line shows the estimated camera path. When there is enough evidence of a floor and walls, it proposes a rectangle or a simple L shape. An L needs clear views of both walls that meet at the inside corner. Check every corner before accepting the result. A missed wall can make the room look bigger than it is. If only part of the room was reconstructed, select the corners in order on the floor plan to trace it. If too few features match, try another take or **Draw room**.

## Connect an iPhone or Android phone

**No phone app, account or certificate installation is needed.** Use Safari on iPhone or Chrome on Android. The devices need internet access to pair and must be able to reach each other over the local network.

1. Connect the phone and computer to the same home Wi-Fi. In the widget, open **3D Home → Scan with phone**. Keep that window open.
2. Scan the QR with the phone camera and open the link in your browser. Check the address is **https://scan.hadesktopwidget.com**. Going to the site without a code shows instructions only. Keep the code private. It works for one room and expires after 15 minutes.
3. Measure the rear lens height above the floor. Enter it in metres or feet and inches. The default is 1.5 m. Choose **Open camera** for live guidance, or **Choose a video** for a recording. Allow local network access if prompted.
4. For a quick outline, allow camera and motion access, tap **Corners only** and stand in one spot. Aim the target at each wall corner where it touches the floor. Hold still and tap **Mark corner**. Go in perimeter order, including recesses. Mark the first corner only once. If the outline crosses itself before you finish, keep marking the remaining corners. Use **Undo** to correct mistakes.
5. Tap **Review outline** after closing the perimeter. Check the numbered corners, then **Send outline**. Keep both screens awake until **Outline received**. If you also need video, choose **Start recording** at the camera screen and follow the recording steps below.

### If the devices cannot connect

- If you refreshed the tab, used the link already or changed networks, choose **New code** in the widget and scan again. For a camera error, check the site's camera permission and open the link in Safari or Chrome instead of an in-app browser.
- Guest Wi-Fi, VPNs, firewalls and local network permissions can prevent direct transfers. Try a home network that allows devices to communicate. Never bypass a certificate warning or forward a port.
- If the direct connection drops, keep the tab open. Choose **Download outline** to keep the marks and lens height. Transfer the JSON file to the computer, go back to the capture screen and choose **Import outline**. You can use this route if the paired widget does not support direct outline transfer. A home backup and a single-room outline are different files.
- **Download video only** saves the clip separately without the marks. Use **Import video** on the desktop. Save any files you want before leaving the phone tab.
- Without internet, import the file directly on the computer. If the widget offers **Use file transfer**, that separate option opens a temporary local listener. Its ordinary HTTP link is **unencrypted** and offers the phone's camera app or file picker without live guidance. Use only on a network you trust.

## Record a room with live feedback

1. Clear a walking path and turn on the lights. Use the rear camera at normal zoom. Measure the lens height above the floor and keep it as constant as possible. A height of 1.5 m is the initial estimate.
2. Tap **Open camera**. Allow the camera and, when prompted, motion and orientation. Tap **Start recording**. The browser recorder captures no audio. Keep the tab in the foreground.
3. If **Mark corner** appears, stand near the middle. Keep the lens over the same spot, tilt down and aim the target at a wall corner where it meets the floor. Hold steady and tap **Mark corner**. Turn in order around the room until each visible floor corner is marked once, then tap **Start walk**. The small overhead sketch shows the marks in green, the lens in white and your current aim in amber. Use **Undo** if needed. For obstructed corners, skip the marks and use video matching. Without usable [motion permission](https://developer.mozilla.org/en-US/docs/Web/API/DeviceOrientationEvent/requestPermission_static), the walk starts directly.
4. Move slowly along the edge of the room, looking across it. Include the floor, furniture edges, each wall and the doorway. Keep a large part of the previous view in frame. Finish near the starting view. The prompts react to light, glare, detail and motion. The guide remembers the last 12 accepted views. If you see a repeat warning, take a sideways step toward a different wall. Distinct views advance the prompts, or tap **Next view**. The ring tracks viewing directions when orientation data is available. Neither indicator verifies that a wall or doorway was seen.
5. Tap **Stop recording** or **Finish**, review, then choose **Retake** or **Send to widget**. Live capture stops at 75 seconds or near the size limit. Transfers accept MP4, MOV or WebM up to 64 MB per room. The phone camera app or a chosen file may include audio and may keep its own copy. If the connection drops, keep the review tab open and retry if available, or save the video as described above.

For video matching, use a clip between 2 seconds and 2 minutes. If the phone detects a clip outside this range without a usable set of corners, you can still download it or retake it with the same active code. If a transfer stalls and **Send to widget** becomes available again, tap it to resend the clip from the beginning.

## Review, correct and save

With three or more valid corner marks, the first estimate comes from intersecting each recorded camera direction with the floor at the measured lens height. **Review video** lets you revisit the marks and, if available, **Rebuild from video** runs the separate matching path. A phone's tilt error or moving the lens between marks can shift corners substantially.

For an L-shaped room, follow the walls in order, including the inside corner. The sketch can stay open while you add corners. Finish the perimeter before choosing **Start walk** on the phone or **Use outline** on the desktop.

1. Check **Floor plan** and the corner numbers. In a video reconstruction, supporting points and the orange camera path remain visible as you correct the outline. **Wall coverage** shows point counts and the fraction observed for each wall. Dashed amber spans have little support. Even a clip with every frame matched can miss an entire recess.
2. Check each flagged span for a missing corner. Drag or insert points, use an L or U template, or choose **Free trace** to redraw over the scan. Use **I checked these walls** after verifying the shape. The widget blocks **Use outline** until you check the warning.
3. Enter the lens height when offered. Choose **Units** for metres or feet and inches. Click a dimension or open **Scale from one wall**, select the reference wall and enter its measured length. A uniform correction scales the plan. Under **Check another wall**, enter an independent length. A discrepancy greater than both 5 cm and 3% of that measurement prompts you to check for distortion. The second entry leaves the first calibration intact. Geometry is stored in metres.
4. Select **Use outline**. **Undo** can return you to the scan, including its reference points and video while this window is open. Set the name, area, floor and height before **Save room**. The default wall height is 2.5 m unless estimated.

## Draw and join rooms

- **Free trace** starts with an empty outline. Click points on the plan or type **Next X** and **Next Z** in metres and press Enter in the Z field to add each corner. X runs right and Z runs down. For a 15 m² L, try `(0,0) (5,0) (5,2) (2.5,2) (2.5,4) (0,4)`. Choose **Finish trace** when the perimeter closes. Under **Floor corners**, select a number to edit its coordinates or outgoing wall length, insert a corner or remove one. Switch to **3D view** to inspect the result.
- **Trace a floor plan** opens a local PNG, JPEG or WebP image up to 12 MB. Enter the real width represented by the whole image in metres. Set its X and Z origin and trace over it. The image stays in the open editor and is omitted from drafts, backups and exports.
- **Focus room** zooms in on the active room. Use **Pan**, **Fit floor**, the zoom buttons and **Expand** for a large layout. With the plan focused, the arrow keys pan, plus and minus zoom, and zero resets the view. Ctrl or Command plus the mouse wheel also zooms. **Turn room** rotates geometry and its markers. **Rotate view** moves the camera. **Mirror room** reflects the room, including its markers, to correct an older reversed layout.
- Drag rooms to snap nearby parallel walls. For precise placement, open **Join rooms**, choose the neighbor and both walls, select **Preview join** and check the rotation before **Apply join**. Alternatively, use **Doorways** to mark the distance along each wall from its first corner. Save the first room, add an anchor to the second and choose the doorway pair under **Align by**. Doorways are part of the room geometry and need no contact sensor.
- Overlapping interiors on the same floor are highlighted and block saving until you move the room, correct the join or explicitly allow overlap. Shared edges and identical footprints on different floors are fine.

## Connect and verify devices

The widget reads accessible floors, areas, devices and entity states. An entity's own area takes priority over the area inherited from its device or parent device. Hidden, disabled, configuration and diagnostic entities are omitted. Entities with a common device registry entry are grouped in expandable lists. Home Assistant area assignments and registries stay unchanged.

1. Open **Place devices**. The list includes devices linked by area. **Add device** lets you search by name, entity ID or area, browse one area, or choose **Unassigned**. If an entity is already in a different room, confirm the move. This affects the local model only.
2. Choose **Place automatically** for suggested starting positions or select a device and click the floor plan. Drag markers, choose the mount and height, or expand **Position** for coordinates in metres. Lights and fans start on the ceiling, outlets low on a wall, and thermostats and media players on a wall. You can change the mount. Adjust **Direction** for motion sensors and cameras. Place a window sensor before using **Link to window** on a blind. Its marker follows the window. Positions are suggestions based on device type. The video does not recognize hardware.
3. Positioning a marker, selecting **Mark verified** or advancing with **Next device** sends no commands. Try opening a door and checking its contact. For a live command, expand **Test device** and check the target and reading. Commands take effect immediately. **Flash light** is available on supported lights and asks for confirmation.
4. **Undo** reverses a layout edit. **Save layout** commits placements and links. **Discard layout changes** discards the pending edits. A live test remains in effect.

## Use the dashboard

- **Right now** lists events across floors using the widget's alert categories, hidden-entity choices and battery threshold. Choose a room alert to open its floor and focus the room. Entries clear as device states change. Some important alerts have no mapped room and appear as text.
- Choose a **Temperature source** if a room has several thermometers. The display includes the sensor name. A chosen sensor that goes offline shows **Unavailable** until it returns or you choose a different source. The room also shows motion and open contacts. When the widget is offline, saved markers remain visible and controls are disabled.
- Only the selected room shows individual markers. A numbered cluster opens a chooser. Expand a physical device or search by device name or entity ID and filter for lights, sensors or openings. Entities beyond the 128-marker limit remain in the list. **Place devices** reports how many still need positions.
- Switch between **Floor plan** and **3D view**, rotate the view or **Focus room**. The widget remembers the selected room, floor, view and rotation on this computer. **Pin floor** adds a shortcut back to a favorite floor.

## Resume or discard a draft

The widget saves room and placement drafts separately from committed rooms, scoped to the current Home Assistant address. Close the window or press Escape, then reopen **3D Home** and choose **Resume** or **Discard**. Drafts can survive a restart. Recovery checks the saved room or layout before applying a draft, so an older edit cannot overwrite a changed layout. **Cancel** in the room editor abandons that edit. **Discard layout changes** does the same for placement.

An unfinished rescan leaves the saved room available. A recovered outline has no original video or point cloud. If the scan had gaps, check it again. Choose **Download video only** before leaving to keep a copy of a phone clip. If storage fails, keep the window open and save your work before closing.

## Repair, rescan and back up

- **New or changed devices** appear as the widget receives updates. A saved marker follows an entity rename when the same registry ID is available and the new name is free. If a link is missing or the name conflicts with another saved device, first check your connection and permissions. Choose **Replace** on a missing device, or **Device link → Replace device** in the placement editor. Replacements keep their position and need verification again. **Remove from room** removes only that room's link. If you remove a linked window, its blinds stay at the last window position.
- **Edit room → Rescan room** keeps the original layout until you review and save its replacement. The new outline starts at the old room's origin. Markers retain their relative coordinates, and wall and ceiling mounts adjust to the new geometry. If the shape forces a marker to another position or wall, the plan shows the former position with a hollow marker and the proposed position with a solid one. Saving retains the device identity and flags the location for **Check position**. Moving the entire room preserves verification.
- **Manage home → Back up home** downloads a private JSON file with room shapes, names, floors, checklist progress, and device links. This model is separate from widget settings and profile sync. Use **Restore backup** on another computer, or choose a local copy if your Home Assistant address changed. Review **Confirmed links**, **Ambiguous links** and **Missing links** before accepting. Exact registry matches retain their verification. A link matched only by entity ID stays read-only. In **Place devices** check the current name and ID before **Confirm link**, or replace a missing device. An invalid backup leaves your current model alone. **Before the last restore** recovers the previous local version when available.
- **Export OBJ** saves measured floor and wall geometry for the active floor in metres, with Y up. It skips unmeasured rooms. The exporter splits concave floors into triangles to preserve cutouts in 3D viewers. It omits device links, room names, video and sensor readings. Use a JSON backup to continue editing.
- **Edit room → Delete** removes a room. **Manage home → Clear 3D Home** removes this address's model, previous restore copy, drafts and saved view after confirmation. Copies for other addresses, files you exported, and Home Assistant stay unchanged.

The prototype supports up to 32 rooms per home, 24 corners per room and 128 markers per room. It is a planning aid. Blank walls, mirrors, repeated patterns, changing zoom and pure rotation can defeat video matching. It cannot recover precise dimensions, furniture, device identities, doors or windows from footage alone. Wall joins and doorway anchors require your input. Capture each room separately.

## Privacy and verification

The widget draws the QR locally. Its random key is in the URL fragment, which the phone clears when the page loads. The Cloudflare Worker serves the phone page and pairs two WebSockets using a hash of that key. Cloudflare sees network metadata such as IP addresses and request times, the opaque pairing ID and two encrypted connection descriptions. The service accepts one offer and one answer, each at most 16 KiB, then closes both sockets. Abandoned pairings expire after 15 minutes. The service accepts neither outline uploads nor video uploads.

The QR key authenticates and encrypts the WebRTC connection descriptions using AES-GCM. The peers exchange local network candidates and use an encrypted data channel, with no external STUN or TURN servers. During capture, the widget receives the stage and a count of corners or clear views. **Send outline** sends only the lens height and ordered marks. **Send to widget** sends a reviewed clip, the lens height and any marked angles and timestamps. An outline file contains the same geometry inputs as **Send outline**. Treat it as private. Home Assistant credentials never go to the phone or the pairing service. Closing the pairing screen ends the session.

The desktop decodes the video locally. Matching uses small JPEGs in a private temporary directory removed at the end of a job. The model retains geometry, labels, area and floor references, checklist progress, hidden links, entity and registry IDs, relative marker positions, selected reading sources, doorway anchors, mounting details and verification flags. Saved layouts and backups omit credentials, video, frames, camera trajectories, live readings and commands. Room names and entity IDs may still reveal personal information. Keep backups private.

### Run headless checks

Run `npm test -- --runInBand home-scan` for the unit and workflow tests. With a compatible development environment, run `node_modules/.cache/home-scan/bin/python3 -I -B scripts/home-scan/test_reconstruct.py` (on Windows use `Scripts\python.exe`). See the [scanner service guide](../services/home-scan/README.md#headless-browser-checks) for the isolated Playwright setup. The three optional scripts exercise distinct paths.

- `check-setup.cjs` covers the disconnected demo, starter map, scaled image tracing, keyboard drawing, room joins, overlap, 32-room editing, up to 129 entities, live tests, floor switching, draft recovery after reload, storage failures and narrow layouts in all six translated packs.
- `check-widget.cjs` loads the production renderer and preload against an in-memory Home Assistant simulation. It checks the exact commands and ordinary control dialogs. Set `HADW_SCAN_ASAR` to a trusted local app archive to exercise shipped files. Use `--local-matcher` with a provisioned development matcher. The optional `--install` flag downloads a fresh private matcher into a temporary folder, resumes a pending sample video import and tests the controls in the resulting room.
- `check-browser.cjs --l-shaped --retry --walk` tests simulated iPhone and Android cameras, encrypted transfer, local reconstruction and OBJ export. It checks six marked corners, direct transfer and recovery from a downloaded outline with recording disabled, a file transfer interrupted after its first block and a real-time recording without access to motion sensors. Use `--outline-only` for just the two recording-free paths.

### Check a real phone

Repeat the same room in iPhone Safari and Android Chrome. Start with a fresh code on each phone and no installed test certificate. Check that the page opens without a warning and waits for a tap before asking for the camera. Cover the lens to trigger a dark warning, turn quickly to trigger a slowdown prompt and watch the count update on the desktop. Mark an asymmetric doorway and an inside corner. Run **Corners only** and compare the numbered sketch with the desktop plan. Repeat with a fresh code, disconnect during review and import the downloaded outline. Check a measured wall and a second independent length. Test a video retake, plain inside walls, and a recording with motion permission denied.

### Optional local hosting for development

If you already have a trusted certificate, set `HADW_SCAN_CERT` and `HADW_SCAN_KEY` to a PEM chain and corresponding private key on the computer. Set `HADW_SCAN_HOST` to a hostname covered by the certificate that resolves locally to the computer, or use a certificate covering the IP address. Set `HADW_SCAN_ADDRESS` to select one of several private IPv4 interfaces. These settings replace hosted pairing with a temporary local HTTPS listener.

```sh
HADW_SCAN_CERT=/path/to/chain.pem HADW_SCAN_KEY=/path/to/key.pem \
  HADW_SCAN_HOST=scan.example.org HADW_SCAN_ADDRESS=192.168.1.50 npm run dev:3d
```

The old test issuer is available only in a source demo explicitly started with `HADW_SCAN_TEST_CA=1`. Leave it off for normal phone testing. If you previously installed that test profile, remove it from the phone's trusted certificates when finished.

### Reproduce the optional sample

The test video is generated under the ignored `out` directory. To create it on another checkout, use a separate environment with NumPy, Pillow and imageio-ffmpeg. These extra packages are only for generating synthetic test footage. For example, on macOS or Linux with Python 3.9–3.12, run the following before starting the demo.

```sh
python3 -m venv node_modules/.cache/room-fixture
node_modules/.cache/room-fixture/bin/python3 -m pip install --only-binary=:all: numpy==1.26.4 Pillow==11.3.0 imageio-ffmpeg==0.6.0
node_modules/.cache/room-fixture/bin/python3 scripts/home-scan/make_sample.py
```

The generator leaves an existing video untouched. Use a different output file for each variant.

- Append `--l-shaped --output out/home-scan/l-room.mp4` to remove a 2.5 × 2 m corner from the 5 × 4 m room. Expect six corners and about 15 m² at the default lens height. Run `check-widget.cjs --install --l-shaped` to verify the saved area, exported mesh and device controls.
- Append `--plain-inside --output out/home-scan/plain-l-room.mp4` to leave both walls of that recess blank. Run `node scripts/home-scan/check-widget.cjs --local-matcher --plain-inside`. A missing recess must be flagged with dashed spans and acceptance blocked until review, even when the matcher tracks every frame.
- Append `--portrait --output out/home-scan/portrait.mp4` for an upright recording from the same route. Set `HADW_SCAN_SAMPLE` to the generated portrait file when running `check-widget.cjs --install`.
- Append `--pan-only --output out/home-scan/pan.mp4` to turn in place. Import it to check that the widget asks for another take when it cannot estimate depth.
