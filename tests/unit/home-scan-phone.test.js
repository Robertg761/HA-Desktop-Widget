// Run the standalone page with a controllable camera, elapsed time and network.
const fs = require('node:fs');
const path = require('node:path');
const messages = require('../../src/home-scan/phone-text.json');
const html = fs.readFileSync(path.join(__dirname, '../../src/home-scan/phone.html'), 'utf8');
const $ = (id) => document.getElementById(id);
const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
const clip = () => new Blob(['1234567890123456789'], { type: 'video/mp4' });
const uploads = () => window.fetch.mock.calls.filter(([route]) => route === '/clip');
let getCamera, permission, track, pixels, recording, onWindow, onDocument;
class Recorder {
  static isTypeSupported(type) {
    return type === 'video/webm;codecs=vp8';
  }
  constructor(_, options) {
    this.mimeType = options.mimeType;
    recording = this;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable({ data: clip() });
    this.onstop();
  }
}
function tilt(alpha, beta = 60) {
  window.dispatchEvent(Object.assign(new Event('deviceorientation'), { alpha, beta, gamma: 0 }));
}
function pick(blob) {
  Object.defineProperty($('pick'), 'files', { value: [blob], configurable: true });
  $('pick').dispatchEvent(new Event('change'));
}
async function boot({
  secure = true,
  language = 'en',
  remaining = 900000,
  pairStatus = 200,
  direct = null,
  fragment,
} = {}) {
  const code = fragment ?? (direct ? 'v1.' + language + '.' + 'a'.repeat(43) : 'single-use');
  history.replaceState({}, '', '/#' + code);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...doc.body.children);
  Object.defineProperty($('live'), 'readyState', { value: 2, configurable: true });
  window.fetch = jest.fn(async (route) => {
    if (route === '/strings')
      return response(
        direct
          ? { direct: true, locales: { en: messages, [language]: messages } }
          : { messages, language }
      );
    if (route === '/pair')
      return response({ token: 'upload', maximum: 2000, remaining }, pairStatus);
    return response({});
  });
  const stream = { getVideoTracks: () => [track], getTracks: () => [track] };
  getCamera = jest.fn(async () => stream);
  permission = jest.fn(async () => 'granted');
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: getCamera },
    configurable: true,
  });
  window.DeviceOrientationEvent = { requestPermission: permission };
  window.isSecureContext = secure;
  window.MediaRecorder = Recorder;
  URL.createObjectURL = jest.fn(() => 'blob:clip');
  URL.revokeObjectURL = jest.fn();
  track = Object.assign(new EventTarget(), {
    stop: jest.fn(),
    getSettings: () => ({ facingMode: 'environment' }),
  });
  pixels = new Uint8ClampedArray(96 * 72 * 4).fill(120);
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  jest.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  jest.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    getImageData: () => ({ data: pixels }),
    drawImage() {},
    clearRect() {},
    moveTo() {},
    lineTo() {},
    beginPath() {},
    closePath() {},
    stroke() {},
    fill() {},
    arc() {},
    fillText() {},
  });
  onWindow = jest.spyOn(window, 'addEventListener');
  onDocument = jest.spyOn(document, 'addEventListener');
  jest.isolateModules(() => {
    if (direct)
      jest.spyOn(require('../../src/home-scan/peer.js'), 'joinScanner').mockResolvedValue(direct);
    require('../../src/home-scan/phone.js');
  });
  await tick();
}

beforeEach(() => {
  jest.useFakeTimers();
  sessionStorage.clear();
  recording = undefined;
});
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  for (const [node, spy] of [
    [window, onWindow],
    [document, onDocument],
  ]) {
    for (const [type, handler] of spy.mock.calls) node.removeEventListener(type, handler);
  }
  document.body.replaceChildren();
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('a QR is exchanged once and HTTP only offers file or native capture, with review before upload', async () => {
  await boot({ secure: false, language: 'ar' });
  expect(location.hash).toBe('');
  expect(document.documentElement.dir).toBe('rtl');
  expect(window.fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer single-use');
  expect(sessionStorage.getItem('room-upload')).toBe('upload');
  expect($('native').hidden).toBe(false);
  expect($('open').hidden).toBe(true);
  expect($('privacy').textContent).toBe(messages.http);
  expect(getCamera).not.toHaveBeenCalled();
  pick(new Blob(['bad'], { type: 'text/html' }));
  expect($('status').textContent).toBe(messages.invalid);
  pick(clip());
  expect($('review').hidden).toBe(false);
  $('again').click();
  expect(URL.revokeObjectURL).toHaveBeenCalled();
  expect(uploads()).toHaveLength(0);
  pick(clip());
  window.fetch.mockResolvedValueOnce(response({}, 503));
  $('send').click();
  await tick();
  expect($('status').textContent).toBe(messages.failed);
  expect($('send').disabled).toBe(false);
  $('send').click();
  await tick();
  expect(uploads()[1][1].headers.Authorization).toBe('Bearer upload');
  expect($('done').hidden).toBe(false);
  expect(sessionStorage.getItem('room-upload')).toBeNull();
});

test('outline only uses a live preview without recording and keeps a retryable file after failure', async () => {
  await boot();
  $('lens').value = '0';
  $('open').click();
  expect(getCamera).not.toHaveBeenCalled();
  $('lens').value = '1.35';
  $('open').click();
  await tick();
  tilt(0);
  await tick(300);
  $('outline').click();
  expect($('countdown').hidden).toBe(true);
  expect($('walk').disabled).toBe(true);
  for (const angle of [0, 90, 180, 270]) {
    tilt(angle);
    await tick(500);
    $('mark').click();
  }
  expect(recording).toBeUndefined();
  expect($('walk').disabled).toBe(false);
  $('walk').click();
  expect(track.stop).toHaveBeenCalled();
  expect($('send').textContent).toBe(messages.sendShape);
  expect($('clip').hidden).toBe(true);
  expect($('saveShape').hidden).toBe(false);
  expect(window.fetch.mock.calls.some(([route]) => route === '/outline')).toBe(false);
  window.fetch.mockResolvedValueOnce(response({}, 503));
  $('send').click();
  await tick();
  expect($('saveShape').href).toBe('blob:clip');
  expect($('status').textContent).toBe(messages.recover);
  $('send').click();
  await tick();
  const body = JSON.parse(window.fetch.mock.calls.filter(([r]) => r === '/outline')[1][1].body);
  expect(body.lens).toBe(1.35);
  expect(body.marks).toHaveLength(4);
  expect(uploads()).toHaveLength(0);
  expect($('done').hidden).toBe(false);
  expect(URL.revokeObjectURL).toHaveBeenCalled();
});

test('feet and inches are sent in metres and motion-free video stays available', async () => {
  await boot();
  $('units').value = 'ft';
  $('units').dispatchEvent(new Event('change'));
  $('feet').value = '4';
  $('inch').value = '12';
  $('open').click();
  expect(getCamera).not.toHaveBeenCalled();
  $('inch').value = '6';
  $('open').click();
  await tick();
  expect($('outline').disabled).toBe(true);
  $('record').click();
  await tick(2600);
  $('stop').click();
  $('send').click();
  await tick();
  expect(Number(uploads()[0][1].headers['X-Capture-Lens'])).toBeCloseTo(1.3716);
});

test('an expired pairing link never opens the camera', async () => {
  await boot({ pairStatus: 403 });
  expect($('status').textContent).toBe(messages.expired);
  expect($('intro').hidden).toBe(true);
  expect(getCamera).not.toHaveBeenCalled();
});

test('permission failures allow a retry or a silent camera-only walk without motion access', async () => {
  await boot();
  expect(getCamera).not.toHaveBeenCalled();
  getCamera.mockRejectedValueOnce(new Error('denied'));
  $('open').click();
  await tick();
  expect($('status').textContent).toBe(messages.permission);
  permission.mockRejectedValueOnce(new Error('motion disabled'));
  $('open').click();
  await tick();
  expect(getCamera).toHaveBeenLastCalledWith(
    expect.objectContaining({
      audio: false,
      video: expect.objectContaining({ facingMode: { ideal: 'environment' } }),
    })
  );
  tilt(0);
  $('record').click();
  expect($('walkRow').hidden).toBe(false);
  pixels.fill(0);
  await tick(250);
  expect($('quality').textContent).toBe(messages.dark);
  track.dispatchEvent(new Event('ended'));
  expect($('review').hidden).toBe(false);
  expect(track.stop).toHaveBeenCalled();
  expect(uploads()).toHaveLength(0);
});

test('choosing a file while camera permission is pending keeps review and stops the late stream', async () => {
  await boot();
  let allow;
  getCamera.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        allow = resolve;
      })
  );
  $('open').click();
  await tick();
  const chosen = clip();
  pick(chosen);
  expect($('review').hidden).toBe(false);
  allow({ getVideoTracks: () => [track], getTracks: () => [track] });
  await tick();
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect($('camera').hidden).toBe(true);
  expect($('review').hidden).toBe(false);
  $('send').click();
  await tick();
  expect(uploads()[0][1].body).toBe(chosen);
});

test('a late permission denial cannot discard the video already in review', async () => {
  await boot();
  let deny;
  getCamera.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        deny = reject;
      })
  );
  $('open').click();
  await tick();
  pick(clip());
  deny(new Error('denied'));
  await tick();
  expect($('review').hidden).toBe(false);
  expect($('download').getAttribute('href')).toBe('blob:clip');
});

test('corner taps recheck the most recent motion before the next frame sample', async () => {
  await boot();
  $('open').click();
  await tick();
  tilt(0);
  $('record').click();
  await tick(500);
  expect($('mark').disabled).toBe(false);
  tilt(65);
  $('mark').click();
  expect($('counter').textContent).toContain('0');
  expect($('quality').textContent).toBe(messages.steady);
  await tick(500);
  $('mark').click();
  expect($('counter').textContent).toContain('1');
});

test('tiny movements across north do not keep a stationary phone from marking', async () => {
  await boot();
  $('open').click();
  await tick();
  tilt(359.8);
  $('record').click();
  for (const angle of [0.1, 359.9, 0.1, 359.8]) {
    tilt(angle);
    await tick(100);
  }
  expect($('mark').disabled).toBe(false);
});

test('a stale reading before recording starts uses the camera-only guide', async () => {
  await boot();
  $('open').click();
  await tick();
  tilt(25);
  await tick(2500);
  $('record').click();
  expect($('markRow').hidden).toBe(true);
  expect($('walkRow').hidden).toBe(false);
});

test('a slow turn made up of small sensor steps still prevents a mark', async () => {
  await boot();
  $('open').click();
  await tick();
  tilt(0);
  $('record').click();
  for (let a = 1; a <= 24; a++) {
    tilt(a);
    await tick(25);
  }
  expect($('mark').disabled).toBe(true);
  await tick(500);
  expect($('mark').disabled).toBe(false);
});

test('a short unmarked take can be kept or retaken without spending the QR', async () => {
  const direct = pairedPhone();
  await boot({ direct });
  $('open').click();
  await tick();
  $('record').click();
  await tick(1050);
  $('stop').click();
  await tick();
  expect($('send').hidden).toBe(true);
  expect($('download').href).toBe('blob:clip');
  $('send').click();
  await tick();
  expect(direct.send).not.toHaveBeenCalled();
  $('again').click();
  pick(clip());
  await tick();
  expect($('send').hidden).toBe(false);
  $('send').click();
  await tick();
  expect(direct.send).toHaveBeenCalledTimes(1);
});

test.each([1.5, 120.5])(
  'rejects a known duration of %s seconds while preserving download',
  async (duration) => {
    await boot();
    pick(clip());
    Object.defineProperty($('clip'), 'duration', { value: duration, configurable: true });
    $('clip').dispatchEvent(new Event('loadedmetadata'));
    expect($('send').hidden).toBe(true);
    expect($('download').href).toBe('blob:clip');
    $('send').click();
    await tick();
    expect(uploads()).toHaveLength(0);
  }
);

test('a stationary turn projects the marked corners and sends their angles and timestamps only on request', async () => {
  await boot();
  $('open').click();
  await tick();
  tilt(0, 90);
  $('record').click();
  expect($('markRow').hidden).toBe(false);
  expect($('mark').disabled).toBe(true);
  expect($('quality').textContent).toBe(messages.aim);
  for (const angle of [0, 90, 180, 270]) {
    tilt(angle);
    await tick(500);
    $('mark').click();
  }
  expect($('footprint').hidden).toBe(false);
  expect($('walk').textContent).toBe(messages.walk);
  $('mark').click();
  expect($('prompt').textContent).toBe(messages.duplicate);
  $('undo').click();
  expect($('counter').textContent).toContain('3');
  $('mark').click();
  $('walk').click();
  expect($('footprint').hidden).toBe(true);
  expect(uploads()).toHaveLength(0);
  $('stop').click();
  expect($('review').hidden).toBe(false);
  expect($('info').textContent).toContain('4');
  $('send').click();
  await tick();
  const { headers, body } = uploads()[0][1];
  expect(headers['Content-Type']).toBe('video/webm');
  expect(JSON.parse(headers['X-Capture-Marks'])).toEqual(
    [0, 90, 180, 270].map((alpha, i) => ({ alpha, beta: 60, gamma: 0, time: (i + 1) * 0.5 }))
  );
  expect(body.type).toBe('video/webm');
  expect($('done').hidden).toBe(false);
});

test('a valid partial L is not marked out of order when only the closing edge crosses a wall', async () => {
  await boot();
  $('open').click();
  await tick();
  tilt(0);
  $('record').click();
  const shape = [
    [4, -1],
    [4, 1],
    [1.5, 1],
    [1.5, 3],
    [-1, 3],
    [-1, -1],
  ];
  for (const [x, z] of shape) {
    tilt(
      (360 + (Math.atan2(-x, z) * 180) / Math.PI) % 360,
      (Math.atan2(Math.hypot(x, z), 1.5) * 180) / Math.PI
    );
    await tick(500);
    $('mark').click();
    expect($('prompt').textContent).not.toBe(messages.outOfOrder);
  }
  expect($('walk').textContent).toBe(messages.walk);
  $('walk').click();
  $('stop').click();
  expect($('info').textContent).toContain('6');
});

test('stopping from the corner view and retaking never reuses partial marks', async () => {
  await boot();
  $('open').click();
  await tick();
  tilt(30);
  $('record').click();
  await tick(400);
  $('mark').click();
  $('countdown').click();
  expect($('info').textContent).toBe(messages.length);
  $('again').click();
  expect($('intro').hidden).toBe(false);
  expect(uploads()).toHaveLength(0);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip');
});

test.each(['expired', 'oversize', 'recorder', 'background'])(
  'stops the camera without a transfer on %s',
  async (cause) => {
    await boot({ remaining: 300 });
    $('open').click();
    await tick();
    $('record').click();
    if (cause === 'expired') await tick(301);
    if (cause === 'oversize') recording.ondataavailable({ data: new Blob([new Uint8Array(2100)]) });
    if (cause === 'recorder') recording.onerror();
    if (cause === 'background') {
      jest.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
    }
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(uploads()).toHaveLength(0);
    if (cause === 'expired') expect($('status').textContent).toBe(messages.expired);
    if (cause === 'recorder') expect($('status').textContent).toBe(messages.interrupted);
    if (cause === 'oversize') expect($('status').textContent).toBe(messages.invalid);
    if (cause === 'background') expect($('review').hidden).toBe(false);
  }
);

test('losing Wi-Fi stops recording and keeps the clip for a deliberate retry', async () => {
  await boot();
  $('open').click();
  await tick();
  $('record').click();
  window.fetch
    .mockRejectedValueOnce(new Error('network'))
    .mockRejectedValueOnce(new Error('network'));
  await tick(4100);
  expect($('review').hidden).toBe(false);
  expect($('status').textContent).toBe(messages.failed);
  expect($('download').download).toBe('3D-Home.webm');
  expect($('download').href).toBe('blob:clip');
  expect(uploads()).toHaveLength(0);
  expect(track.stop).toHaveBeenCalledTimes(1);
  $('send').click();
  await tick();
  expect($('done').hidden).toBe(false);
  expect($('download').hasAttribute('href')).toBe(false);
  expect(uploads()).toHaveLength(1);
});

test('expiry during review disables transfer but preserves a local copy until the tab closes', async () => {
  await boot({ remaining: 250 });
  pick(clip());
  await tick(251);
  expect(sessionStorage.getItem('room-upload')).toBeNull();
  expect($('review').hidden).toBe(false);
  expect($('send').hidden).toBe(true);
  expect($('download').href).toBe('blob:clip');
  expect($('download').download).toBe('3D-Home.mp4');
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('pagehide'));
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip');
});

function pairedPhone() {
  return {
    direct: true,
    active: jest.fn(() => true),
    maximum: 1024,
    remaining: 600000,
    connect: jest.fn(async () => {}),
    report: jest.fn(),
    close: jest.fn(),
    send: jest.fn(async (_video, _marks, showProgress) => {
      showProgress(0.5);
      showProgress(1);
    }),
  };
}
test('hosted page without a QR only shows instructions and does not try to pair', async () => {
  const direct = pairedPhone();
  await boot({ direct, fragment: '' });
  expect($('options').hidden).toBe(true);
  expect($('about').textContent).toBe(messages.welcome);
  expect(direct.connect).not.toHaveBeenCalled();
  expect(getCamera).not.toHaveBeenCalled();
  expect(window.fetch).toHaveBeenCalledTimes(1);
});
test('hosted video stays on the phone until Send, then uses only the paired channel', async () => {
  const direct = pairedPhone();
  await boot({ direct, language: 'ar' });
  expect(document.documentElement.dir).toBe('rtl');
  expect(location.hash).toBe('');
  expect(sessionStorage.length).toBe(0);
  expect(direct.connect).not.toHaveBeenCalled();
  $('open').click();
  await tick();
  expect(direct.connect).toHaveBeenCalledTimes(1);
  $('record').click();
  await tick(2100);
  expect(direct.report).toHaveBeenCalledWith(
    'recording',
    expect.stringMatching(/^move-/),
    expect.anything()
  );
  $('stop').click();
  await tick();
  expect($('review').hidden).toBe(false);
  expect(direct.send).not.toHaveBeenCalled();
  expect(window.fetch).toHaveBeenCalledTimes(1);
  $('send').click();
  await tick();
  expect(direct.send).toHaveBeenCalledWith(expect.any(Blob), [], expect.any(Function), 1.5);
  expect($('upload').value).toBe(1);
  expect($('done').hidden).toBe(false);
  expect(direct.close).toHaveBeenCalled();
  expect(window.fetch).toHaveBeenCalledTimes(1);
});
test('a blocked peer connection keeps a download available and does not switch to HTTP upload', async () => {
  const direct = pairedPhone();
  direct.connect.mockRejectedValue(new Error('blocked'));
  await boot({ direct });
  pick(clip());
  await tick();
  expect($('status').textContent).toBe(messages.manual);
  expect($('send').hidden).toBe(true);
  expect($('download').href).toBe('blob:clip');
  expect($('privacy').hidden).toBe(true);
  $('send').click();
  await tick();
  expect(direct.send).not.toHaveBeenCalled();
  expect(window.fetch).toHaveBeenCalledTimes(1);
});
test('an interrupted direct transfer can be retried with the same recording', async () => {
  const direct = pairedPhone();
  direct.send.mockRejectedValueOnce(new Error('timeout'));
  await boot({ direct });
  const file = clip();
  pick(file);
  await tick();
  $('send').click();
  await tick();
  expect($('status').textContent).toBe(messages.failed);
  expect($('download').href).toBe('blob:clip');
  $('send').click();
  await tick();
  expect(direct.send).toHaveBeenNthCalledWith(2, file, [], expect.any(Function), 1.5);
  expect($('done').hidden).toBe(false);
  expect(window.fetch).toHaveBeenCalledTimes(1);
});

test('an idle orientation sensor falls back to the visual guide and can resume mid-walk', async () => {
  await boot({ direct: pairedPhone() });
  $('open').click();
  await tick();
  tilt(15);
  $('record').click();
  await tick(2100);
  // A textured frame with a stale sensor used to leave the visual guide frozen.
  for (let i = 0; i < pixels.length; i += 4) {
    const v = (i / 4) % 4 < 2 ? 64 : 196;
    pixels.set([v, v, v, 255], i);
  }
  $('walk').click();
  await tick(250);
  expect($('sweep').hidden).toBe(true);
  expect($('prompt').textContent).toBe(messages.move);
  expect($('counter').textContent).toContain('1');
  tilt(10);
  await tick(250);
  expect($('sweep').hidden).toBe(false);
  $('stop').click();
  await tick();
  expect($('review').hidden).toBe(false);
});
