# 3D Home phone scanner

[Scan a room](../../docs/3d-home.md) from **Scan with phone** in the widget. The public address is [scan.hadesktopwidget.com](https://scan.hadesktopwidget.com/). Opening the address alone shows instructions. A fresh code from the widget is needed to pair.

## What runs here

- The build script bundles a fixed list of files from `src/home-scan` and only the capture prompts from the language packs. It never uploads the project directory, desktop settings, reconstruction tools or test videos.
- The widget generates a 32-byte key. The QR carries that key in a URL fragment. Each peer uses its SHA-256 digest as the pairing ID. Keep live QR images and links out of logs and bug reports.
- The desktop reserves a pair via `/v1/desktop/<id>`. The phone joins via `/v1/phone/<id>`. The Durable Object exchanges one authenticated, encrypted WebRTC offer and answer, then closes both sockets. Only the role, deadline and send state are attached to a socket. An alarm closes abandoned sockets after 15 minutes.
- The Worker accepts GET and WebSocket upgrades only. It has no video API, media storage or TURN relay. The direct WebRTC channel carries progress, then a reviewed outline or video. The encrypted offer advertises outline support. A standalone outline contains a version, lens height in metres and 3–24 ordered marks in an 8 KiB maximum JSON file. No video is recorded in this mode. The widget validates the same structure for downloads, direct transfer and the optional authenticated local listener. Older widgets can still receive a clip. If a direct outline cannot be sent, keep the download and use **Import outline** with a compatible widget. The optional local file transfer module is excluded from the hosted bundle.

## Local development

Install the repository dependencies first. Start the Worker from this directory with Node.js 22.18 or later. Local development uses no Cloudflare login or production bindings.

```sh
npx --yes wrangler@4.160.1 dev --local --no-infer-origin-from-routes --ip 127.0.0.1 --port 8791
```

Loopback works for headless browsers on the same machine. A physical phone needs a reachable HTTPS domain. For an interactive local demo, launch from the repository root with `HADW_SCAN_ORIGIN=http://127.0.0.1:8791 npm run dev:3d`. Only a development build honors that override.

## Headless browser checks

The optional integration script uses the widget's real 3D Home renderer and QR, with a small test bridge in place of Electron IPC. Chromium and WebKit run in temporary browser contexts. The phone camera and orientation are synthetic. The test uses the actual MediaRecorder, pairing service, WebRTC data channel and geometry code. It checks recovery from a denied camera request, capture without motion data, retakes, live feedback, camera release, transfer, saved room area and the exported OBJ. It also disables MediaRecorder, transfers a six-corner outline at a 1.35 m lens height, then repeats with an interrupted connection. The downloaded JSON must reproduce the 15 m² L without invoking the matcher. A separate disconnect check verifies the video download. No app window opens.

From the repository root, use an isolated directory for the test dependencies. Only the phone browser check needs the local Worker. The setup and production widget checks intercept or block network traffic in temporary browser profiles. They do not launch Electron or access real devices.

```sh
tools=$(mktemp -d)
npm install --prefix "$tools" --no-save playwright@1.66.1 jsqr@1.4.0
"$tools/node_modules/.bin/playwright" install chromium webkit
NODE_PATH="$tools/node_modules" node scripts/home-scan/check-setup.cjs
npm run build:renderer
NODE_PATH="$tools/node_modules" node scripts/home-scan/check-widget.cjs
NODE_PATH="$tools/node_modules" node scripts/home-scan/check-browser.cjs
```

- For `check-widget.cjs`, set `HADW_SCAN_ASAR` to a trusted local build's `app.asar` to check the packaged renderer and preload instead of the checkout. Optionally append `--install` to test a first import of the [sample video](../../docs/3d-home.md#reproduce-the-optional-sample) on a supported desktop. This option downloads the private runtime from GitHub and the Python Package Index, runs the matcher from a temporary folder and removes it afterwards.
- To reuse a development matcher, run `npm run setup:3d` once and pass `--local-matcher` to `check-widget.cjs`. Add `--plain-inside` with the blank-wall fixture to check that missing spans block acceptance.
- Use `check-widget.cjs --install --l-shaped` with the [L-shaped sample](../../docs/3d-home.md#reproduce-the-optional-sample) to check that the missing corner is preserved in the room and the OBJ export.
- Run `check-browser.cjs --outline-only` to exercise direct outline transfer and the download fallback. Neither case needs fixtures or a matcher.
- Append `--l-shaped` to `check-browser.cjs` to simulate marking six corners with the phone and verify the 15 m² floor. This mode uses synthetic orientations and needs no sample file.
- Append `--retry` to include the file test, choose the sample while camera permission is pending and interrupt the transfer after its first acknowledged block. The second attempt must complete with the same code. This needs the same sample and matcher as `--file`.
- Append `--file` to `check-browser.cjs` to transfer and reconstruct the [sample video](../../docs/3d-home.md#reproduce-the-optional-sample). Append `--walk` to play the sample through the simulated camera in real time, deny motion access and check that the guide advances, the desktop receives progress and the browser's recording can be reconstructed. The flags can be combined. Both need the sample and a local matcher. Run `npm run setup:3d` first or point `HADW_SCAN_PYTHON` at the absolute path of a provisioned interpreter.
- Append `--hosted` to explicitly run against the deployed service instead of the local Worker. This creates real short-lived pairings. Hosted checks skip the new direct outline cases unless explicitly passed `--outline-only`. It never selects a personal video.
- The browser tests cannot verify a physical lens, motion accuracy, device permissions or router behavior. Use the [hardware checklist](../../docs/3d-home.md#check-a-real-phone) before release.

## Deploy

Run `npm test -- --runInBand home-scan` and `node scripts/locale-packs.cjs check` from the repository root. Validate the build in this directory with `npx --yes wrangler@4.160.1 deploy --dry-run --strict`. Wrangler runs the allowlisted build automatically.

After merging to main, use the protected [Deploy Workers workflow](../../.github/workflows/deploy-workers.yml) and select **home-scan**. The Worker owns only the scanner subdomain. Keep the Durable Object migration history when changing its class. If the pairing protocol changes, support existing released desktop clients or introduce a new versioned path. Recheck the hosted flow with a new QR after deployment.
