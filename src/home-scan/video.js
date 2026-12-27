import {
  measureFrame,
  qualityIssue,
  sampleVideo,
  validDuration,
  SAMPLE_HEIGHT,
  SAMPLE_WIDTH,
} from './quality.js';

// Hand the solver evenly spaced views of one room. Decoding and transcoding
// happen inside the sandboxed renderer, never in the Python process.
export const MAX_FILE_SIZE = 512 * 1024 * 1024;
const MAX_FRAMES = 180;
const MIN_FRAMES = 8;

function waitFor(video, event, signal, act) {
  return new Promise((resolve, reject) => {
    const end = (error) => {
      clearTimeout(timer);
      video.removeEventListener(event, ready);
      video.removeEventListener('error', fail);
      signal.removeEventListener('abort', cancel);
      if (error) reject(new Error(error));
      else resolve();
    };
    const ready = () => end();
    const fail = () => end('decode');
    const cancel = () => end('canceled');
    const timer = setTimeout(fail, 12000);
    video.addEventListener(event, ready);
    video.addEventListener('error', fail);
    signal.addEventListener('abort', cancel);
    if (signal.aborted) return cancel();
    try {
      act();
    } catch {
      fail();
    }
  });
}

export async function openVideo(video, url, signal) {
  await waitFor(video, 'loadeddata', signal, () => {
    video.src = url;
  });
  if (!video.videoWidth || !video.videoHeight) throw new Error('decode');
  // Streamed WebM files from MediaRecorder often omit the duration element.
  // Seeking past the end makes Chromium read the last timestamp.
  if (!Number.isFinite(video.duration)) {
    await waitFor(video, 'seeked', signal, () => {
      video.currentTime = 1e6;
    });
    await waitFor(video, 'seeked', signal, () => {
      video.currentTime = 0;
    });
  }
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('decode');
  return video.duration;
}

function jpeg(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('decode'));
      },
      'image/jpeg',
      0.86
    );
  });
}

export async function extractFrames(video, signal, progress) {
  const { duration, videoWidth, videoHeight } = video;
  if (!validDuration(duration)) throw new Error('length');
  const count = Math.min(MAX_FRAMES, Math.max(12, Math.round(duration * 3)));
  const frame = document.createElement('canvas');
  const ratio = Math.min(1, 960 / Math.max(videoWidth, videoHeight));
  frame.width = Math.round(videoWidth * ratio);
  frame.height = Math.round(videoHeight * ratio);
  const ctx = frame.getContext('2d', { alpha: false });
  const thumb = document.createElement('canvas');
  thumb.width = SAMPLE_WIDTH;
  thumb.height = SAMPLE_HEIGHT;
  const analysis = thumb.getContext('2d', { willReadFrequently: true });
  const frames = [];
  let total = 0,
    firstView,
    changed = false;
  const issues = { dark: 0, glare: 0, detail: 0 };
  for (let i = 0; i < count; i++) {
    if (signal.aborted) throw new Error('canceled');
    await waitFor(video, 'seeked', signal, () => {
      video.currentTime = (duration * (i + 0.5)) / count;
    });
    const sample = measureFrame(sampleVideo(video, analysis));
    const issue = qualityIssue(sample);
    if (issue) issues[issue]++;
    // Sparse walls and darker images can still contain useful SIFT points.
    // Discard only near blank frames, keeping the sequence in capture order.
    if (sample.edges > 0.002 && sample.dark < 0.95 && sample.white < 0.95) {
      // A paused recording can contain hundreds of sharp copies of the
      // same view. Ignore tiny differences introduced by video compression.
      if (!firstView) firstView = sample.pixels;
      else if (!changed) {
        let difference = 0;
        for (let j = 0; j < firstView.length; j++)
          difference += Math.abs(firstView[j] - sample.pixels[j]);
        changed = difference > firstView.length * 2;
      }
      ctx.drawImage(video, 0, 0, frame.width, frame.height);
      const blob = await jpeg(frame);
      total += blob.size;
      if (total > 40 * 1024 * 1024 || blob.size > 768 * 1024) throw new Error('size');
      frames.push(new Uint8Array(await blob.arrayBuffer()));
    }
    progress((i + 1) / count);
  }
  const issue = Object.keys(issues).find((key) => issues[key] >= count / 2);
  if (frames.length < MIN_FRAMES || !changed) throw new Error(issue || 'coverage');
  return { frames, issue };
}
