// Shared between the phone's live guide and the desktop's video sampler.
// Small luminance images are enough to reject bad views. This measures image
// changes, not the percentage of the building seen or which objects are visible.
export const SAMPLE_WIDTH = 96;
export const SAMPLE_HEIGHT = 72;
export const validDuration = (seconds) =>
  Number.isFinite(seconds) && seconds >= 2 && seconds <= 120;

export function measureFrame(rgba, previous = null) {
  const w = SAMPLE_WIDTH,
    h = SAMPLE_HEIGHT;
  const pixels = new Uint8Array(w * h);
  let light = 0,
    dark = 0,
    white = 0,
    edges = 0,
    sharpness = 0;
  for (let i = 0; i < pixels.length; i++) {
    const j = 4 * i;
    const p = (77 * rgba[j] + 150 * rgba[j + 1] + 29 * rgba[j + 2]) >> 8;
    pixels[i] = p;
    light += p;
    if (p < 22) dark++;
    if (p > 245) white++;
    if (i > w && i % w > 0) {
      const dx = p - pixels[i - 1],
        dy = p - pixels[i - w];
      if (Math.abs(dx) + Math.abs(dy) > 24) edges++;
      sharpness += Math.abs(dx + dy);
    }
  }
  const n = pixels.length;
  const motion =
    previous?.pixels?.length === n ? estimateShift(previous.pixels, pixels, w, h) : null;
  return {
    pixels,
    light: light / n,
    dark: dark / n,
    white: white / n,
    edges: edges / n,
    sharpness: sharpness / n,
    motion,
  };
}

// Bounded block matching. Comparing the best alignment with a still image
// separates a slow sweep from a sudden loss of overlap or a large exposure jump.
function estimateShift(before, after, width, height) {
  let still = 0,
    best = Infinity,
    dx = 0,
    dy = 0;
  for (let y = -6; y <= 6; y++) {
    for (let x = -9; x <= 9; x++) {
      let error = 0,
        count = 0;
      for (let row = 8; row < height - 8; row += 4) {
        for (let col = 10; col < width - 10; col += 4) {
          const i = row * width + col;
          error += Math.abs(before[i] - after[i + y * width + x]);
          count++;
        }
      }
      error /= count;
      if (x === 0 && y === 0) still = error;
      if (error < best) {
        best = error;
        dx = x;
        dy = y;
      }
    }
  }
  return { still, error: best, shift: Math.hypot(dx, dy), dx, dy };
}

export function qualityIssue(sample) {
  if (sample.light < 43 || sample.dark > 0.62) return 'dark';
  if (sample.light > 225 || sample.white > 0.55) return 'glare';
  const flow = sample.motion;
  if (flow && ((flow.error > 24 && flow.still > 32) || (flow.shift >= 8.8 && flow.still > 14)))
    return 'fast';
  if (sample.edges < 0.022 || sample.sharpness < 3.8) return 'detail';
  return null;
}

export function createGuide() {
  let previous = null,
    stillSince = null,
    lastAccepted = -Infinity;
  // A short loop or sway must not count as exploring a new wall. Compare
  // small luminance samples after compensating for exposure changes. Keep
  // only a few seconds in memory, never camera images or identifiers.
  const recent = [];
  function similar(a, b) {
    let difference = 0,
      count = 0;
    const exposure = a.light - b.light;
    for (let i = 0; i < a.pixels.length; i += 13) {
      difference += Math.abs(a.pixels[i] - b.pixels[i] - exposure);
      count++;
    }
    return difference / count < 8;
  }
  let views = 0,
    stage = 0,
    stageViews = 0;
  let stageStart = null;
  function advance() {
    if (stageViews < 3 || stage >= 3) return false;
    stage++;
    stageViews = 0;
    stageStart = null;
    return true;
  }
  return {
    sample(data, now) {
      stageStart ??= now;
      const sample = measureFrame(data, previous);
      previous = sample;
      let issue = qualityIssue(sample);
      const flow = sample.motion;
      if (flow && flow.still < 4) stillSince ??= now;
      else stillSince = null;
      if (!issue && stillSince !== null && now - stillSince > 1400) issue = 'still';
      if (!issue && now - lastAccepted >= 550) {
        if (recent.some((view) => similar(view, sample))) {
          if (recent.length > 1 && now - lastAccepted >= 1000) issue = 'repeat';
        } else {
          views++;
          stageViews++;
          recent.push(sample);
          if (recent.length > 12) recent.shift();
          lastAccepted = now;
        }
      }
      return { issue, views, stage, stageViews };
    },
    advance,
    // Hands-free prompts, never a claim that the doorway was recognized.
    // Hold on the walls until there is a broad sweep, or until there have
    // been enough distinct views on a phone without orientation data.
    suggestNext(now, directions) {
      if (stageStart === null || now - lastAccepted > 800) return false;
      const elapsed = now - stageStart;
      if (stage === 0 && stageViews >= 6 && elapsed >= 5500) return advance();
      if (
        stage === 1 &&
        stageViews >= 12 &&
        elapsed >= 12000 &&
        (directions === undefined || directions >= 8)
      )
        return advance();
      if (stage === 2 && stageViews >= 5 && elapsed >= 7500) return advance();
      return false;
    },
  };
}

export function sampleVideo(video, context) {
  context.drawImage(video, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT);
  return context.getImageData(0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT).data;
}

// Bearing of the rear lens on the horizontal plane, also when the phone is
// held sideways. The yaw origin can be arbitrary, as all sectors are relative
// to the first clear view. Never claim that a particular wall was detected.
export function bearing({ alpha, beta, gamma } = {}) {
  if (![alpha, beta, gamma].every(Number.isFinite)) return null;
  const rad = Math.PI / 180;
  const x = -Math.sin(gamma * rad),
    y = Math.sin(beta * rad) * Math.cos(gamma * rad);
  if (Math.hypot(x, y) < 0.4) return null;
  return (Math.atan2(x, y) / rad - alpha + 720) % 360;
}

export function createSweep() {
  let origin = null;
  const seen = new Set();
  return function observe(orientation, clear) {
    const angle = bearing(orientation || {});
    if (angle === null) return null;
    if (origin === null) {
      if (!clear) return null;
      origin = angle;
    }
    const current = Math.floor(((angle - origin + 375) % 360) / 30);
    if (clear) seen.add(current);
    return { current, seen };
  };
}
