import {
  createGuide,
  createSweep,
  sampleVideo,
  validDuration,
  SAMPLE_WIDTH,
  SAMPLE_HEIGHT,
} from './quality.js';
import { joinScanner, parseCode } from './peer.js';
import { outlineFile } from './transfer.js';
import {
  feetAndInches,
  toMetres,
  floorRay,
  sketchProjection,
  fromCorners,
  MAX_CORNERS,
  validOutline,
  validTrace,
} from './geometry.js';

const element = (id) => document.getElementById(id);
const live = element('live');
const clip = element('clip');
const sample = document.createElement('canvas');
sample.width = SAMPLE_WIDTH;
sample.height = SAMPLE_HEIGHT;
const context = sample.getContext('2d', { willReadFrequently: true });
const canGuide = window.isSecureContext && navigator.mediaDevices?.getUserMedia;
const MAX_SECONDS = 75;
const instructions = ['move', 'walls', 'door', 'loop'];
let connection,
  pairing,
  connecting = false,
  manual = false;
let messages = {},
  maximum = 0,
  expiry;
let mode = 'waiting',
  recording = null,
  stream = null,
  elapsedFrom = 0,
  timer;
let lens = 1.5,
  markingOnly = false,
  outlineUrl = null;
let lastOrientation = null,
  steadyFrom = null,
  marks = [],
  guide,
  sweep,
  video = null;
let tempMessageUntil = 0,
  generation = 0,
  healthTimer,
  recordingLimit,
  captureProgress,
  interrupted = false;
const t = (key) => messages[key] || '';
const number = (value) => value.toLocaleString(document.documentElement.lang);
const showText = (id, text) => {
  if (element(id).textContent !== text) element(id).textContent = text;
};
const status = (key) => showText('status', t(key));

function readHeight() {
  const height =
    element('units').value === 'm'
      ? element('lens').valueAsNumber
      : toMetres(element('feet').valueAsNumber, element('inch').valueAsNumber);
  if (!(height >= 0.5 && height <= 2.5)) {
    status('lensRange');
    return false;
  }
  lens = height;
  status('');
  return true;
}
element('units').onchange = () => {
  const metric = element('units').value === 'm';
  element('metric').hidden = !metric;
  element('feetField').hidden = element('inchField').hidden = metric;
  element('lens').value = Number(lens.toFixed(4));
  const [ft, inch] = feetAndInches(lens);
  element('feet').value = ft;
  element('inch').value = inch;
  status('');
};
for (const id of ['lens', 'feet', 'inch']) element(id).onchange = readHeight;

function display(next) {
  mode = next;
  status('');
  for (const id of ['intro', 'camera', 'review', 'done']) element(id).hidden = id !== next;
  element('privacy').hidden = manual || !['intro', 'review'].includes(next);
  element('retry').hidden = true;
}

// Until the user taps Send, only the guide step and a count leave the phone.
async function report(phase, signal) {
  if (!manual && !connecting)
    await connection.report(phase, phase === 'recording' ? captureProgress : undefined, signal);
}

function checkConnection() {
  let misses = 0,
    pending = false;
  healthTimer = setInterval(async () => {
    if (pending || mode !== 'camera' || !connection) return;
    pending = true;
    const attempt = generation;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      await report(recording || markingOnly ? 'recording' : 'connected', controller.signal);
      misses = 0;
    } catch (error) {
      if (generation !== attempt) return;
      if (error.message === 'expired') expire();
      else if (++misses >= 2) {
        // A dead zone during a walk must not throw away a recording. Stop
        // filming, keep the clip in this tab and let the person retry.
        if (markingOnly) {
          manualTransfer();
          clearInterval(healthTimer);
        } else if (recording) {
          interrupted = true;
          finish();
        } else {
          reset();
          status('failed');
        }
      }
    } finally {
      clearTimeout(timeout);
      pending = false;
    }
  }, 2000);
}

function notify(phase) {
  if (connection) report(phase).catch(() => {});
}

const pairingKey = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
async function pair() {
  try {
    display('waiting');
    const config = await (
      await fetch('/strings', { credentials: 'omit', redirect: 'error' })
    ).json();
    const code = parseCode(pairingKey);
    const locale = code?.language || navigator.language.split('-')[0];
    const language = config.locales?.[locale] ? locale : 'en';
    const strings = config.direct ? { language, messages: config.locales[language] } : config;
    messages = strings.messages;
    document.documentElement.lang = strings.language;
    document.documentElement.dir = strings.language === 'ar' ? 'rtl' : 'ltr';
    document.title = t('app');
    document.querySelectorAll('[data-text]').forEach((node) => {
      node.textContent = t(node.dataset.text);
    });
    status('waiting');
    if (config.direct) {
      if (!pairingKey) {
        showText('about', t('welcome'));
        element('options').hidden = true;
        showText('privacy', t('private'));
        display('intro');
        return;
      }
      if (!code) throw new Error('expired');
      pairing?.abort();
      pairing = new AbortController();
      connection = await joinScanner(location.origin, code.key, pairing.signal, manualTransfer);
    } else {
      if (code) throw new Error('expired');
      const { joinLocal } = await import('./local-phone.js');
      connection = await joinLocal(pairingKey);
    }
    maximum = connection.maximum;
    expiry = setTimeout(expire, connection.remaining);
    element('countdown').setAttribute('aria-label', t('stop'));
    element('open').hidden = !canGuide;
    element('units').setAttribute('aria-label', t('lens'));
    element('record').hidden = !window.MediaRecorder;
    element('native').hidden = !!(canGuide && window.MediaRecorder);
    element('limited').hidden = !!canGuide;
    showText(
      'privacy',
      t(connection.direct || location.protocol === 'https:' ? 'private' : 'http')
    );
    display('intro');
  } catch (error) {
    showText(
      'status',
      t(error.message === 'expired' ? 'expired' : 'failed') || 'Open a new code in the widget.'
    );
    element('retry').hidden = error.message === 'expired';
  }
}

function orientation({ alpha, beta, gamma }) {
  if (![alpha, beta, gamma].every(Number.isFinite)) return;
  const now = performance.now();
  // Compare against the start of the steady interval. Several small changes
  // can add up to a large turn between two camera samples.
  const old = steadyFrom;
  const stale = !lastOrientation || now - lastOrientation.at >= 2000;
  lastOrientation = { alpha, beta, gamma, at: now };
  if (
    stale ||
    !old ||
    Math.abs(beta - old.beta) > 1.2 ||
    Math.abs(gamma - old.gamma) > 1.2 ||
    Math.abs(((alpha - old.alpha + 540) % 360) - 180) > 1.2
  )
    steadyFrom = lastOrientation;
}

function releaseCamera() {
  generation++;
  markingOnly = false;
  clearInterval(timer);
  clearTimeout(recordingLimit);
  clearInterval(healthTimer);
  window.removeEventListener('deviceorientation', orientation);
  if (recording) {
    const recorder = recording;
    recording = null;
    if (recorder.state !== 'inactive') recorder.stop();
  }
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  live.srcObject = null;
  element('open').disabled = false;
  element('countdown').hidden = true;
  lastOrientation = steadyFrom = null;
  captureProgress = null;
}

function releaseVideo() {
  clip.onloadedmetadata = clip.ondurationchange = null;
  if (clip.src) {
    const url = clip.src;
    clip.pause();
    element('download').removeAttribute('href');
    clip.removeAttribute('src');
    clip.load();
    URL.revokeObjectURL(url);
  }
  if (outlineUrl) URL.revokeObjectURL(outlineUrl);
  outlineUrl = null;
  element('saveShape').removeAttribute('href');
  element('saveShape').hidden = true;
  video = null;
  element('shoot').value = element('pick').value = '';
}

function forgetSession() {
  clearTimeout(expiry);
  connection?.close();
  connection = null;
}

function expire() {
  if (mode === 'done') return;
  forgetSession();
  if (markingOnly && fromCorners(marks, lens)) {
    reviewOutline();
    return;
  }
  if (recording) {
    // Allow the final dataavailable event to finish before closing the stream.
    finish();
    return;
  }
  releaseCamera();
  if (video || outlineUrl) {
    element('send').hidden = element('again').hidden = true;
  } else display('expired');
  status(outlineUrl ? 'recover' : 'expired');
}

function reset() {
  releaseCamera();
  releaseVideo();
  marks = [];
  interrupted = false;
  if (!connection) return expire();
  display('intro');
  if (manual) status('manual');
  notify('connected');
}

function setControls(row) {
  for (const id of ['recordRow', 'markRow', 'walkRow']) element(id).hidden = id !== row;
  element('steps').hidden = row !== 'walkRow';
  element('target').hidden = row === 'walkRow';
  element('sweep').hidden = true;
  element('footprint').hidden = true;
  element('countdown').hidden = row === 'recordRow' || markingOnly;
  element('motionNote').hidden = row !== 'recordRow';
  element('outline').disabled = true;
  element('walk').disabled = markingOnly;
  element('exitMarks').hidden = !markingOnly || row !== 'markRow';
}

// A guest network or VPN may isolate two devices. Keep guidance, review
// and download available even if a direct connection cannot be established.
function manualTransfer() {
  if (!connection || mode === 'done') return;
  manual = true;
  element('send').hidden = element('privacy').hidden = true;
  status(outlineUrl && !video ? 'recover' : 'manual');
}

async function connectDirect() {
  if (!connection?.direct || manual) return;
  connecting = true;
  if (mode === 'review') status('waiting');
  try {
    await connection.connect();
    if (connection && !manual && mode === 'review') status(interrupted ? 'failed' : '');
  } catch {
    manualTransfer();
  } finally {
    connecting = false;
  }
}

async function openCamera() {
  if (!readHeight()) return;
  if (connection?.direct && !manual && !connection.active()) return expire();
  const attempt = ++generation;
  const button = element('open');
  button.disabled = true;
  status('opening');
  try {
    // iOS asks for orientation on a user gesture. A refusal still allows a camera-only walk.
    const sensor = window.DeviceOrientationEvent;
    let permission = 'granted';
    if (typeof sensor?.requestPermission === 'function') {
      try {
        permission = await sensor.requestPermission();
      } catch {
        permission = 'denied';
      }
    }
    if (permission === 'granted' && generation === attempt)
      window.addEventListener('deviceorientation', orientation);
    if (generation !== attempt) return;
    const source = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 24, max: 30 },
      },
    });
    if (generation !== attempt) {
      source.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = source;
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (generation !== attempt) return;
      if (recording) finish();
      else if (markingOnly && fromCorners(marks, lens)) reviewOutline();
      else {
        reset();
        status('interrupted');
      }
    });
    // Negotiation can take a few seconds on a phone. Capture and the local
    // guide are independent, so show the preview as soon as we have frames.
    if (connection?.direct) void connectDirect();
    live.srcObject = stream;
    live.muted = true;
    display('camera');
    setControls('recordRow');
    if (manual) status('manual');
    await live.play();
    if (generation !== attempt) return;
    guide = createGuide();
    showText('counter', '');
    showText('quality', '');
    showText('prompt', t('ready'));
    timer = setInterval(update, 200);
    checkConnection();
  } catch {
    if (generation !== attempt) return;
    reset();
    status('permission');
  } finally {
    if (attempt === generation) button.disabled = false;
  }
}

function tip(key) {
  tempMessageUntil = performance.now() + 1900;
  showText('prompt', t(key));
}

function cornerAim(now) {
  const ray = lastOrientation && now - lastOrientation.at < 2000 && floorRay(lastOrientation);
  return { ray, warning: !ray ? 'aim' : now - steadyFrom.at < 220 ? 'steady' : null };
}

function update() {
  if (!stream || live.readyState < 2) return;
  const now = performance.now();
  const { issue, stage, views, stageViews } = guide.sample(sampleVideo(live, context), now);
  if (!recording && !markingOnly) {
    const ready =
      lastOrientation &&
      now - lastOrientation.at < 2000 &&
      stream.getVideoTracks()[0]?.getSettings?.().facingMode !== 'user';
    element('outline').disabled = !ready;
    element('motionNote').hidden = !!ready;
    showText('quality', t(issue === 'still' ? null : issue));
    return;
  }
  const seconds = Math.floor((now - elapsedFrom) / 1000);
  const time =
    number(Math.floor(seconds / 60)) +
    ':' +
    (seconds % 60).toLocaleString(document.documentElement.lang, { minimumIntegerDigits: 2 });
  showText('countdown', time);
  if (!element('markRow').hidden) {
    captureProgress = 'corners-' + marks.length;
    element('undo').disabled = !marks.length;
    const { ray: angle, warning: motion } = cornerAim(now);
    const warning = motion || (['glare', 'dark', 'fast'].includes(issue) ? issue : null);
    element('mark').disabled = !!warning || marks.length >= MAX_CORNERS;
    showText('quality', t(warning));
    showText('counter', t('corners') + ' · ' + number(marks.length));
    const rays = marks.map(floorRay);
    const points = rays.map(([x, z]) => [x * lens, z * lens]);
    const closed = validOutline(points);
    const invalid = !closed && !validTrace(points);
    drawFootprint(rays, angle, closed, invalid);
    element('walk').disabled = markingOnly && !closed;
    showText('walk', t(markingOnly ? 'check' : closed ? 'walk' : 'skip'));
    if (now > tempMessageUntil)
      showText('prompt', t(invalid ? 'outOfOrder' : marks.length ? 'markNext' : 'markFirst'));
  } else {
    captureProgress = instructions[stage] + '-' + views;
    showText('quality', t(issue));
    const sweepData =
      lastOrientation && now - lastOrientation.at < 2000 ? sweep?.(lastOrientation, !issue) : null;
    element('sweep').hidden = !sweepData;
    if (sweepData) {
      const { current, seen } = sweepData;
      element('sweep')
        .querySelectorAll('i')
        .forEach((node, i) => {
          node.classList.toggle('seen', seen.has(i));
          node.classList.toggle('here', i === current);
        });
    }
    if (!issue && guide.suggestNext(now, sweepData?.seen.size)) {
      element('next').disabled = true;
      return;
    }
    showText('counter', t('views') + ' · ' + number(views));
    showText('prompt', t(stage === 1 && sweepData ? 'sweep' : instructions[stage]));
    element('next').disabled = stageViews < 3 && stage < 3;
    showText('next', t(stage === 3 ? 'finish' : 'next'));
    element('steps')
      .querySelectorAll('i')
      .forEach((node, i) => {
        node.className = i === stage ? 'current' : i < stage ? 'passed' : '';
      });
  }
}

// Live top-down preview in units of lens height. Keep the phone in the
// centre and the first marked direction at the top, independent of north.
function drawFootprint(points, aim, closed, invalid, canvas = element('footprint')) {
  canvas.hidden = !marks.length;
  if (canvas.hidden) return;
  const ctx = canvas.getContext('2d');
  const { at, scale } = sketchProjection(points);
  const dot = (point, radius, color) => {
    ctx.beginPath();
    ctx.arc(...point, radius, 0, 2 * Math.PI);
    ctx.fillStyle = color;
    ctx.fill();
  };
  ctx.clearRect(0, 0, 192, 192);
  ctx.lineWidth = 4;
  const color = invalid ? '#ff837a' : '#80ecd8';
  ctx.strokeStyle = color;
  ctx.beginPath();
  points.forEach((point) => ctx.lineTo(...at(point)));
  if (closed) {
    ctx.closePath();
    ctx.fillStyle = 'rgba(128,236,216,0.18)';
    ctx.fill();
  }
  ctx.stroke();
  ctx.font = 'bold 10px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  points.forEach((point, i) => {
    const here = at(point);
    dot(here, 8, color);
    ctx.fillStyle = '#0e1720';
    ctx.fillText(number(i + 1), ...here);
  });
  if (aim) {
    const distance = Math.hypot(...aim) * scale;
    const end = at(aim.map((value) => value * Math.min(1, 85 / distance)));
    ctx.strokeStyle = '#ffcb84';
    ctx.beginPath();
    ctx.moveTo(96, 96);
    ctx.lineTo(...end);
    ctx.stroke();
    dot(end, 6, '#ffcb84');
  }
  dot([96, 96], 6, '#fff');
}

function mark() {
  if ((!recording && !markingOnly) || marks.length >= MAX_CORNERS || element('mark').disabled)
    return;
  // Motion events can arrive between the last guide update and the tap.
  const { ray, warning } = cornerAim(performance.now());
  if (warning) {
    element('mark').disabled = true;
    showText('quality', t(warning));
    return;
  }
  if (
    marks.some((item) => {
      const [x, z] = floorRay(item);
      return Math.hypot(x - ray[0], z - ray[1]) < 0.16;
    })
  ) {
    tip('duplicate');
    return;
  }
  const { alpha, beta, gamma } = lastOrientation;
  marks.push({
    alpha,
    beta,
    gamma,
    time: markingOnly ? marks.length : (performance.now() - elapsedFrom) / 1000,
  });
  tempMessageUntil = 0;
  update();
}

function startOutline() {
  if (!stream || recording || markingOnly || element('outline').disabled) return;
  markingOnly = true;
  marks = [];
  tempMessageUntil = 0;
  elapsedFrom = performance.now();
  setControls('markRow');
  update();
  notify('recording');
}

function walk() {
  if (markingOnly) return reviewOutline();
  if (!fromCorners(marks, lens)) marks = [];
  guide = createGuide();
  setControls('walkRow');
  update();
}

function startRecording() {
  if (!stream || recording || markingOnly) return;
  const data = [];
  let size = 0,
    failed = false;
  try {
    const mimeType = [
      'video/mp4;codecs=avc1.42E01E',
      'video/webm;codecs=vp8',
      'video/mp4',
      'video/webm',
    ].find((type) => MediaRecorder.isTypeSupported?.(type));
    const recorder = new MediaRecorder(stream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 3500000,
    });
    recorder.ondataavailable = (event) => {
      if (recording !== recorder || !event.data.size) return;
      size += event.data.size;
      if (size > maximum) {
        failed = true;
        finish();
        return;
      }
      data.push(event.data);
      if (size > maximum * 0.9) finish();
    };
    recorder.onerror = () => {
      if (recording === recorder) {
        reset();
        status('interrupted');
      }
    };
    recorder.onstop = () => {
      if (recording !== recorder) return;
      recording = null;
      releaseCamera();
      if (failed || !data.length) {
        reset();
        status(failed ? 'invalid' : 'interrupted');
        return;
      }
      const type = (recorder.mimeType || data[0].type || mimeType || '').split(';')[0];
      review(new Blob(data, { type }), (performance.now() - elapsedFrom) / 1000);
    };
    interrupted = false;
    recorder.start(1000);
    recording = recorder;
    // Timed separately from video frame updates in case the camera stalls.
    recordingLimit = setTimeout(finish, MAX_SECONDS * 1000);
    marks = [];
    tempMessageUntil = 0;
    elapsedFrom = performance.now();
    guide = createGuide();
    sweep = createSweep();
    const facing = stream.getVideoTracks()[0]?.getSettings?.().facingMode;
    const hasMotion = lastOrientation && elapsedFrom - lastOrientation.at < 2000;
    setControls(hasMotion && facing !== 'user' ? 'markRow' : 'walkRow');
    update();
    notify('recording');
  } catch {
    reset();
    status('interrupted');
  }
}

function finish() {
  if (recording?.state === 'recording') recording.stop();
}

function showReview(only) {
  showText('reviewTitle', t(only ? 'check' : 'review'));
  showText('send', t(only ? 'sendShape' : 'send'));
  showText('complete', t(only ? 'gotShape' : 'complete'));
  element('download').hidden = clip.hidden = only;
  element('shape').hidden = !only;
  if (marks.length) {
    const file = new Blob([outlineFile(marks, lens)], { type: 'application/json' });
    outlineUrl = URL.createObjectURL(file);
    const save = element('saveShape');
    save.hidden = false;
    save.href = outlineUrl;
  }
  display('review');
  if (!connection) return expire();
  if (only && (manual || !connection.supportsOutline)) {
    element('send').hidden = true;
    status('recover');
    return;
  }
  if (interrupted) status('failed');
  if (connection.direct) {
    if (manual) status('manual');
    else {
      element('send').disabled = true;
      connectDirect().then(() => {
        if (mode !== 'review' || !connection) return;
        element('send').disabled = false;
        if (!manual) notify('review');
      });
    }
  } else notify('review');
}

function reviewOutline() {
  if (!markingOnly || !fromCorners(marks, lens)) return;
  releaseCamera();
  drawFootprint(marks.map(floorRay), null, true, false, element('shape'));
  showText(
    'info',
    t('corners') + ' · ' + number(marks.length) + ' · ' + t('lens') + ' ' + number(lens) + ' m'
  );
  element('send').hidden = manual || !connection;
  showReview(true);
}

function review(blob, recordedSeconds) {
  if (!blob) return;
  const type = blob.type.split(';')[0].toLowerCase();
  if (
    !['video/webm', 'video/mp4', 'video/quicktime'].includes(type) ||
    blob.size < 16 ||
    blob.size > maximum
  ) {
    reset();
    status('invalid');
    return;
  }
  video = blob;
  if (!fromCorners(marks, lens)) marks = [];
  clip.src = URL.createObjectURL(video);
  const download = element('download');
  const extension = type === 'video/quicktime' ? 'mov' : type.slice('video/'.length);
  download.href = clip.src;
  download.download = '3D-Home.' + extension;
  // A one-use transfer should not be spent on a clip the matcher will
  // reject. Some MediaRecorder containers omit duration until the first
  // seek. Fall back to the recording clock and leave unknown files usable.
  function checkLength() {
    if (video !== blob) return;
    const duration =
      Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : recordedSeconds;
    const invalid = !marks.length && duration !== undefined && !validDuration(duration);
    element('send').hidden = invalid || manual || !connection;
    showText(
      'info',
      marks.length ? t('corners') + ' · ' + number(marks.length) : invalid ? t('length') : ''
    );
  }
  clip.onloadedmetadata = clip.ondurationchange = checkLength;
  checkLength();
  showReview(false);
}

async function send() {
  if (
    (!video && !outlineUrl) ||
    !connection ||
    manual ||
    element('send').hidden ||
    element('send').disabled
  )
    return;
  clip.pause();
  status('sending');
  element('send').disabled = element('again').disabled = true;
  try {
    if (connection.direct) {
      const progress = element('upload');
      progress.value = 0;
      progress.hidden = false;
      progress.setAttribute('aria-label', t('sending'));
      const percent = new Intl.NumberFormat(document.documentElement.lang, { style: 'percent' });
      const reportProgress = (fraction) => {
        progress.value = fraction;
        showText('status', t('sending') + ' ' + percent.format(fraction));
      };
      await connection.send(video, marks, reportProgress, lens);
    } else await connection.send(video, marks, undefined, lens);
    forgetSession();
    releaseVideo();
    display('done');
  } catch (error) {
    if (!connection || error.message === 'expired') expire();
    else if (manual || (connection.direct && !connection.active())) manualTransfer();
    else status(!video && outlineUrl ? 'recover' : 'failed');
  } finally {
    element('upload').hidden = true;
    element('send').disabled = element('again').disabled = false;
  }
}

for (let i = 0; i < 12; i++) element('sweep').append(document.createElement('i'));
element('open').onclick = openCamera;
element('native').onclick = () => element('shoot').click();
element('choose').onclick = () => element('pick').click();
for (const id of ['shoot', 'pick']) {
  element(id).onchange = (event) => {
    const file = event.target.files[0];
    if (!file || mode !== 'intro' || !readHeight()) return;
    // A file can be picked while getUserMedia is waiting for permission.
    // Invalidate that request before its resolution can replace this review.
    releaseCamera();
    review(file);
  };
}
element('record').onclick = startRecording;
element('outline').onclick = startOutline;
element('exitMarks').onclick = reset;
element('close').onclick = element('again').onclick = reset;
element('walk').onclick = walk;
element('undo').onclick = () => {
  marks.pop();
  tempMessageUntil = 0;
  update();
};
element('mark').onclick = mark;
element('next').onclick = () => {
  if (!guide.advance()) finish();
  else update();
};
element('stop').onclick = element('countdown').onclick = finish;
element('send').onclick = send;
element('retry').onclick = pair;
window.addEventListener('pagehide', () => {
  pairing?.abort();
  releaseCamera();
  releaseVideo();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && element('open').disabled && !stream) reset();
  if (document.hidden && stream) {
    if (recording) finish();
    else if (markingOnly && fromCorners(marks, lens)) reviewOutline();
    else reset();
  }
});
pair();
