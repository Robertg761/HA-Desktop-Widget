/* global module, require */

const DESKTOP_PIN_DEFAULT_BOUNDS = { width: 168, height: 148 };
const CAMERA_RATIO = 16 / 9;
const DESKTOP_PIN_WIDE_BOUNDS = { width: 328, height: 156 };
const DESKTOP_PIN_TINY_MIN_BOUNDS = { width: 140, height: 110 };
const DESKTOP_PIN_SMALL_ACTION_MIN_BOUNDS = { width: 156, height: 122 };
const DESKTOP_PIN_DENSE_MIN_BOUNDS = { width: 168, height: 148 };
const DESKTOP_PIN_MEDIA_MIN_BOUNDS = { width: 260, height: 148 };
const DESKTOP_PIN_SCENE_MIN_BOUNDS = { width: 97, height: 83 };
// The "Text and control size" steps; pin content zooms by the same factor as the main window.
const DESKTOP_PIN_UI_SCALES = [1, 1.15, 1.3, 1.5];
const { isStripId } = require('./desktop-strips.cjs');
const { resolveDesktopPinProfile } = require('./desktop-pin-support.cjs');

function normalizeDesktopPinScale(scale) {
  const number = Number(scale);
  return DESKTOP_PIN_UI_SCALES.includes(number) ? number : 1;
}

// Rounds up so zoomed content still fits; the epsilon absorbs float noise such as 120 * 1.15.
function scaleDesktopPinSize(size, scale = 1) {
  const factor = normalizeDesktopPinScale(scale);
  return {
    width: Math.ceil(size.width * factor - 1e-6),
    height: Math.ceil(size.height * factor - 1e-6),
  };
}

function normalizeEntityId(entityId) {
  if (typeof entityId !== 'string') return '';
  return entityId.trim();
}

function getDesktopPinDomain(entityId = '') {
  const normalizedEntityId = normalizeEntityId(entityId);
  if (!normalizedEntityId) return '';
  const [domain = ''] = normalizedEntityId.split('.');
  return domain;
}

function getDesktopPinBaseBounds(entityId = '', scale = 1) {
  if (getDesktopPinDomain(entityId) === 'camera') {
    return scaleDesktopPinSize({ width: 384, height: 216 }, scale);
  }
  return scaleDesktopPinSize(
    getDesktopPinDomain(entityId) === 'media_player'
      ? DESKTOP_PIN_WIDE_BOUNDS
      : DESKTOP_PIN_DEFAULT_BOUNDS,
    scale
  );
}

function getDesktopPinMinBounds(entityId = '', scale = 1) {
  return scaleDesktopPinSize(getUnscaledDesktopPinMinBounds(entityId), scale);
}

function getUnscaledDesktopPinMinBounds(entityId = '') {
  const domain = getDesktopPinDomain(entityId);
  if (isStripId(entityId)) return { width: 100, height: 72 };
  if (domain === 'scene') {
    return { ...DESKTOP_PIN_SCENE_MIN_BOUNDS };
  }
  if (domain === 'script') {
    return { ...DESKTOP_PIN_TINY_MIN_BOUNDS };
  }

  switch (resolveDesktopPinProfile(entityId).family) {
    case 'scene':
      return { ...DESKTOP_PIN_SCENE_MIN_BOUNDS };
    case 'sensor':
    case 'timer':
      return { ...DESKTOP_PIN_TINY_MIN_BOUNDS };
    case 'light':
    case 'fan':
    case 'climate':
    case 'cover':
    case 'weather':
    case 'numeric':
    case 'enum':
      return { ...DESKTOP_PIN_DENSE_MIN_BOUNDS };
    case 'vacuum':
      return { ...DESKTOP_PIN_SMALL_ACTION_MIN_BOUNDS };
    case 'media':
      return { ...DESKTOP_PIN_MEDIA_MIN_BOUNDS };
    case 'camera':
      return { width: 240, height: 135 };
    case 'toggle':
    case 'action':
    case 'presence':
    case 'unsupported':
    default:
      return { ...DESKTOP_PIN_SMALL_ACTION_MIN_BOUNDS };
  }
}

function roundFinite(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round(number) : fallback;
}

/**
 * @typedef {{width: number, height: number}} PinSize
 * @typedef {PinSize & {x: number, y: number}} PinRect
 * @param {Partial<PinSize> | null} [bounds]
 */
function normalizeDesktopPinContentMinBounds(bounds = null) {
  if (!bounds || typeof bounds !== 'object') return null;
  const width = roundFinite(bounds.width, NaN);
  const height = roundFinite(bounds.height, NaN);
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

// Content minimums are CSS pixels at 100%, like the domain minimums they extend.
function resolveDesktopPinMinBounds(entityId = '', contentMinBounds = null, scale = 1) {
  const baseMinBounds = getDesktopPinMinBounds(entityId, scale);
  let normalizedContentMinBounds = normalizeDesktopPinContentMinBounds(contentMinBounds);
  if (!normalizedContentMinBounds) {
    return { ...baseMinBounds };
  }
  normalizedContentMinBounds = scaleDesktopPinSize(normalizedContentMinBounds, scale);

  return {
    width: Math.max(baseMinBounds.width, normalizedContentMinBounds.width),
    height: Math.max(baseMinBounds.height, normalizedContentMinBounds.height),
  };
}

function inferResizeAnchors(bounds = {}, previousBounds = {}) {
  const nextX = Number(bounds.x);
  const nextY = Number(bounds.y);
  const nextWidth = Number(bounds.width);
  const nextHeight = Number(bounds.height);
  const prevX = Number(previousBounds.x);
  const prevY = Number(previousBounds.y);
  const prevWidth = Number(previousBounds.width);
  const prevHeight = Number(previousBounds.height);

  return {
    anchorRight:
      Number.isFinite(nextX) &&
      Number.isFinite(nextWidth) &&
      Number.isFinite(prevX) &&
      Number.isFinite(prevWidth) &&
      nextX !== prevX &&
      nextWidth !== prevWidth,
    anchorBottom:
      Number.isFinite(nextY) &&
      Number.isFinite(nextHeight) &&
      Number.isFinite(prevY) &&
      Number.isFinite(prevHeight) &&
      nextY !== prevY &&
      nextHeight !== prevHeight,
  };
}

function clampDesktopPinBounds(
  bounds = {},
  {
    entityId = '',
    contentMinBounds = null,
    fallbackOrigin = { x: 0, y: 0 },
    workArea = { x: 0, y: 0, width: 1280, height: 720 },
    previousBounds = null,
    scale = 1,
  } = {}
) {
  const baseBounds = getDesktopPinBaseBounds(entityId, scale);
  const minBounds = resolveDesktopPinMinBounds(entityId, contentMinBounds, scale);
  const safeWorkArea = {
    x: roundFinite(workArea?.x, 0),
    y: roundFinite(workArea?.y, 0),
    width: Math.max(1, roundFinite(workArea?.width, 1280)),
    height: Math.max(1, roundFinite(workArea?.height, 720)),
  };

  let width = roundFinite(bounds.width, baseBounds.width);
  let height = roundFinite(bounds.height, baseBounds.height);
  let x = roundFinite(bounds.x, roundFinite(fallbackOrigin?.x, safeWorkArea.x));
  let y = roundFinite(bounds.y, roundFinite(fallbackOrigin?.y, safeWorkArea.y));

  const rawRight = x + width;
  const rawBottom = y + height;
  const { anchorRight, anchorBottom } = inferResizeAnchors(bounds, previousBounds || {});

  width = Math.max(minBounds.width, Math.min(width, safeWorkArea.width));
  height = Math.max(minBounds.height, Math.min(height, safeWorkArea.height));

  if (getDesktopPinDomain(entityId) === 'camera') {
    width = Math.max(
      minBounds.width,
      Math.min(width, Math.floor(safeWorkArea.height * CAMERA_RATIO))
    );
    height = Math.max(minBounds.height, Math.round(width / CAMERA_RATIO));
  }

  if (anchorRight) {
    x = rawRight - width;
  }
  if (anchorBottom) {
    y = rawBottom - height;
  }

  const maxX = safeWorkArea.x + Math.max(0, safeWorkArea.width - width);
  const maxY = safeWorkArea.y + Math.max(0, safeWorkArea.height - height);

  x = Math.min(Math.max(x, safeWorkArea.x), maxX);
  y = Math.min(Math.max(y, safeWorkArea.y), maxY);

  return { x, y, width, height };
}

/**
 * Where a new pin opens: the first spot, walking left along each row from the top-right corner of
 * the work area, that no other pin and not the main widget covers. Null when the screen is full,
 * so the caller can fall back to cascading from the corner.
 *
 * @param {{size?: PinSize, workArea?: PinRect, occupied?: PinRect[], gap?: number}} options
 *   `size` and `occupied` are window sizes and rectangles on screen.
 */
function findFreeDesktopPinOrigin({ size, workArea, occupied = [], gap = 16 } = {}) {
  const width = roundFinite(size?.width, NaN);
  const height = roundFinite(size?.height, NaN);
  const area = {
    x: roundFinite(workArea?.x, 0),
    y: roundFinite(workArea?.y, 0),
    width: roundFinite(workArea?.width, NaN),
    height: roundFinite(workArea?.height, NaN),
  };
  if (![width, height, area.width, area.height].every(Number.isFinite)) return null;

  const margin = 24;
  const taken = occupied.filter(
    (rect) =>
      ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(Number(rect?.[key]))) &&
      Number(rect.width) > 0 &&
      Number(rect.height) > 0
  );
  const overlaps = (x, y) =>
    taken.some(
      (rect) =>
        x < rect.x + rect.width &&
        x + width > rect.x &&
        y < rect.y + rect.height &&
        y + height > rect.y
    );

  for (let y = area.y + margin; y + height <= area.y + area.height - margin; y += height + gap) {
    for (let x = area.x + area.width - margin - width; x >= area.x + margin; x -= width + gap) {
      if (!overlaps(x, y)) return { x, y };
    }
  }
  return null;
}

/**
 * Where a home's first pin opens: beside the main widget, level with its top, so the person sees
 * it appear. It goes on the side with more room. Null when the pin fits on neither side (the
 * widget fills a small screen), so the caller can use the corner instead.
 *
 * @param {{size?: PinSize, workArea?: PinRect, beside?: PinRect, gap?: number}} options
 *   `beside` is the widget's rectangle on screen; like `size`, in window pixels.
 */
function findDesktopPinOriginBeside({ size, workArea, beside, gap = 16 } = {}) {
  const rectangle = (rect) =>
    rect && ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(rect[key]))
      ? {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        }
      : null;
  const width = roundFinite(size?.width, NaN);
  const height = roundFinite(size?.height, NaN);
  const area = rectangle(workArea);
  const widget = rectangle(beside);
  if (!area || !widget || !Number.isFinite(width) || !Number.isFinite(height)) return null;

  // Closer to the screen's edge than the corner spots sit: a widget parked near an edge still
  // gets its pin on the other side, and a pin is never cut off by the edge.
  const edge = 8;
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  const y = Math.min(Math.max(widget.y, area.y + edge), bottom - edge - height);
  if (y < area.y + edge) return null;

  const onRight = widget.x + widget.width + gap;
  const onLeft = widget.x - gap - width;
  const roomOnRight = right - (widget.x + widget.width);
  const roomOnLeft = widget.x - area.x;
  for (const x of roomOnRight >= roomOnLeft ? [onRight, onLeft] : [onLeft, onRight]) {
    if (x >= area.x + edge && x + width <= right - edge) return { x, y };
  }
  return null;
}

/**
 * Saved bounds after a corner handle asks for a new size.
 *
 * The edge opposite the handle stays where it is on screen, whatever the interface scale or the
 * minimum size, and the dragged edge stops at the work area's edge instead of pushing the pin
 * back inside it (which slid the far edge across the screen). `workArea` is the one the drag began
 * on, so a pin that grows across a monitor boundary keeps following the pointer.
 *
 * The step starts from the window as it is drawn, not from the saved position: a scaled pin that
 * was nudged back inside the work area is resized from where it appears, so it never jumps back to
 * its saved origin once it shrinks enough to fit there. The returned position is that on-screen one.
 *
 * @param {Partial<PinRect>} startBounds - Saved bounds before
 *   this step; sizes are at 100%, the position is the saved one, before any nudge back on screen.
 * @param {Partial<PinSize> & {corner?: string, dragStart?: PinSize}} request - The size asked for.
 * @returns {{x: number, y: number, width: number, height: number}}
 */
function resizeDesktopPinBounds(
  startBounds = {},
  request = {},
  {
    entityId = '',
    contentMinBounds = null,
    workArea = { x: 0, y: 0, width: 1280, height: 720 },
    scale = 1,
  } = {}
) {
  const minBounds = resolveDesktopPinMinBounds(entityId, contentMinBounds);
  const baseBounds = getDesktopPinBaseBounds(entityId);
  const factor = normalizeDesktopPinScale(scale);
  const safeWorkArea = {
    x: roundFinite(workArea?.x, 0),
    y: roundFinite(workArea?.y, 0),
    width: Math.max(1, roundFinite(workArea?.width, 1280)),
    height: Math.max(1, roundFinite(workArea?.height, 720)),
  };
  const startWidth = roundFinite(startBounds.width, baseBounds.width);
  const startHeight = roundFinite(startBounds.height, baseBounds.height);
  const startWindow = getDesktopPinWindowBounds(startBounds, {
    entityId,
    contentMinBounds,
    fallbackOrigin: safeWorkArea,
    workArea: safeWorkArea,
    scale: factor,
  });
  const { x: startX, y: startY } = startWindow;
  const right = startX + startWindow.width;
  const bottom = startY + startWindow.height;
  const corner = typeof request.corner === 'string' ? request.corner : 'bottom-right';
  const growsLeft = corner.endsWith('left');
  const growsUp = corner.startsWith('top');

  const room = {
    width: growsLeft ? right - safeWorkArea.x : safeWorkArea.x + safeWorkArea.width - startX,
    height: growsUp ? bottom - safeWorkArea.y : safeWorkArea.y + safeWorkArea.height - startY,
  };
  const fit = (requested, fallback, minimum, available) =>
    Math.max(
      minimum,
      Math.min(roundFinite(requested, fallback), Math.floor((available + 1e-6) / factor))
    );
  let width = fit(request.width, startWidth, minBounds.width, room.width);
  let height = fit(request.height, startHeight, minBounds.height, room.height);
  if (getDesktopPinDomain(entityId) === 'camera') {
    // A vertical drag (or keyboard step) must also drive the width. Limit both axes
    // before anchoring so the opposite corner never walks across the screen.
    const origin = request.dragStart || startBounds;
    const vertical =
      Math.abs(height - roundFinite(origin.height, startHeight)) * CAMERA_RATIO >
      Math.abs(width - roundFinite(origin.width, startWidth));
    const maxWidth = Math.floor(Math.floor(room.height / factor) * CAMERA_RATIO);
    width = fit(
      vertical ? height * CAMERA_RATIO : width,
      startWidth,
      minBounds.width,
      Math.min(room.width, maxWidth * factor)
    );
    height = Math.round(width / CAMERA_RATIO);
  }
  const windowSize = scaleDesktopPinSize({ width, height }, factor);

  return {
    x: growsLeft ? right - windowSize.width : startX,
    y: growsUp ? bottom - windowSize.height : startY,
    width,
    height,
  };
}

/**
 * Native window bounds for saved pin bounds at a given interface scale.
 *
 * Saved bounds keep the pin's size at 100% and its screen position, so changing the scale never
 * rewrites them: the window grows or shrinks from the saved top-left corner and is only nudged
 * back inside the work area for display, and returning to 100% restores the saved window exactly.
 */
function getDesktopPinWindowBounds(bounds = {}, options = {}) {
  const scale = normalizeDesktopPinScale(options.scale);
  const width = Number(bounds?.width);
  const height = Number(bounds?.height);
  const scaledSize =
    Number.isFinite(width) && Number.isFinite(height)
      ? scaleDesktopPinSize({ width, height }, scale)
      : {};
  return clampDesktopPinBounds(
    { x: bounds?.x, y: bounds?.y, ...scaledSize },
    { ...options, previousBounds: null, scale }
  );
}

module.exports = {
  DESKTOP_PIN_DEFAULT_BOUNDS,
  DESKTOP_PIN_WIDE_BOUNDS,
  DESKTOP_PIN_TINY_MIN_BOUNDS,
  DESKTOP_PIN_SMALL_ACTION_MIN_BOUNDS,
  DESKTOP_PIN_DENSE_MIN_BOUNDS,
  DESKTOP_PIN_MEDIA_MIN_BOUNDS,
  DESKTOP_PIN_SCENE_MIN_BOUNDS,
  DESKTOP_PIN_UI_SCALES,
  normalizeEntityId,
  normalizeDesktopPinScale,
  getDesktopPinDomain,
  getDesktopPinBaseBounds,
  getDesktopPinMinBounds,
  normalizeDesktopPinContentMinBounds,
  resolveDesktopPinMinBounds,
  clampDesktopPinBounds,
  resizeDesktopPinBounds,
  findFreeDesktopPinOrigin,
  findDesktopPinOriginBeside,
  getDesktopPinWindowBounds,
};
