/** Fit pin labels and mode rows as window dimensions and fonts change. */

// Three modes share the default pin's row and four a bigger pin's, and in some languages their
// names are too long for it: in French "Chaud/Froid", "Désactivé" and "Chauffe" were each cut
// short at the default size, and in German at 200x170 all four. A row that cannot hold its modes
// offers fewer, down to two, hiding the last one that is not the active mode (nor the one with
// focus). The names are measured where they are drawn, so the row is fitted again each time the
// pin is drawn (a new state), when its font has loaded and when the row's width changes: a pin is
// drawn for its new size before its window has that size, and a pin dragged from 168x148 to
// 280x200 had fitted its four modes into the old 150px row and kept three.
const DESKTOP_PIN_CLIMATE_MIN_FITTED_MODES = 2;

const desktopPinModeRowObserver =
  typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
        // Fitting changes layout, which an observer must not do while it is being delivered. Only
        // a new width counts: what the fitting changes is the row's buttons, not its width. A row
        // the pin has drawn again is reported once more as it leaves, and is let go: the observer
        // would keep it otherwise.
        requestAnimationFrame(() => {
          for (const { target } of entries) {
            if (!target.isConnected) {
              desktopPinModeRowObserver.unobserve(target);
            } else if (target.dataset.fitWidth !== String(target.clientWidth)) {
              fitDesktopPinClimateModes(target.closest('.desktop-pin-climate-control'));
            }
          }
        });
      })
    : null;

function fitDesktopPinClimateModes(root) {
  const row = root?.querySelector?.('.desktop-pin-climate-modes');
  if (!row?.isConnected) return;
  desktopPinModeRowObserver?.observe(row);
  const buttons = [...row.querySelectorAll('.desktop-pin-climate-mode')];
  buttons.forEach((button) => {
    button.hidden = false;
  });
  row.dataset.fitWidth = String(row.clientWidth);
  // A window that has not been laid out has nothing to measure.
  if (!row.clientWidth) return;
  const shown = () => buttons.filter((button) => !button.hidden);
  const cut = () =>
    shown().some((button) => {
      const label = button.querySelector('.desktop-pin-panel-button-label');
      return !!label && label.scrollWidth > label.clientWidth;
    });
  for (let index = buttons.length - 1; index >= 0; index -= 1) {
    if (shown().length <= DESKTOP_PIN_CLIMATE_MIN_FITTED_MODES || !cut()) return;
    const button = buttons[index];
    if (button.dataset.active === 'true' || button === document.activeElement) continue;
    button.hidden = true;
  }
}

function fitDesktopPinRows(container) {
  container?.querySelectorAll?.('.desktop-pin-climate-control').forEach(fitDesktopPinClimateModes);
  fitDesktopPinTexts(container);
}

// A reading too wide for its pin shrinks until it fits, where it was cut with an ellipsis (#264): a
// solar pin's "4,285.6 W" at the Large text size with its icon hidden lost its unit. It shrinks no
// further than three quarters of its size at the Normal text size, which keeps it readable; past
// that the ellipsis comes back and the tile's tooltip has the whole reading. A name, and the line
// under it, shrink back towards their Normal size but no smaller: a long name has always been cut,
// and a Normal-sized name that is cut stays as it was. The text and name scales on the pin say how
// big the Normal size is. The timer's countdown and the lamp's presets size themselves, and a media
// pin's title and artist are cut like any long title, so those are left alone.
const DESKTOP_PIN_FITTED_TEXTS = [
  {
    selector: [
      '.desktop-pin-panel-value:not(.desktop-pin-timer-readout)',
      '.desktop-pin-panel-kpi',
      '.desktop-pin-light-meter-value',
      '.desktop-pin-light-state-value',
      '.desktop-pin-climate-target-value',
    ].join(', '),
    scaleProperty: '--desktop-pin-text-scale',
    floor: 0.75,
  },
  {
    selector: [
      '.desktop-pin-panel-name',
      '.desktop-pin-light-name',
      '.desktop-pin-panel-status',
      '.desktop-pin-light-status',
    ].join(', '),
    scaleProperty: '--desktop-pin-name-scale',
    floor: 1,
  },
];

// Below this a reading is hard to read on any screen, whatever its Normal size.
const DESKTOP_PIN_FIT_MIN_FONT_PX = 9;

const DESKTOP_PIN_FIT_STEP = 0.92;

const DESKTOP_PIN_FIT_MAX_STEPS = 12;

// Whether a pin's text is cut: wider than its own box (the ellipsis), more lines than its line
// clamp shows, or running past a box around it (a reading beside its icon pushes past the meter).
function isDesktopPinTextCut(element, root) {
  if (element.scrollWidth > element.clientWidth + 1) return true;
  const style = window.getComputedStyle(element);
  const lineClamp = style.webkitLineClamp || style.getPropertyValue('-webkit-line-clamp');
  if (lineClamp && lineClamp !== 'none' && element.scrollHeight > element.clientHeight + 1) {
    return true;
  }
  const range = document.createRange();
  range.selectNodeContents(element);
  const text = range.getBoundingClientRect?.();
  if (!text?.width) return false;
  // Chromium can replace the unit with an ellipsis even when scrollWidth and clientWidth
  // round to the same pixel. Compare the unrounded text and box widths too (#264).
  if (style.textOverflow === 'ellipsis' && text.width > element.getBoundingClientRect().width) {
    return true;
  }
  for (let box = element.parentElement; box; box = box.parentElement) {
    const bounds = box.getBoundingClientRect();
    if (text.left < bounds.left - 0.5 || text.right > bounds.right + 0.5) return true;
    if (box === root) break;
  }
  return false;
}

function fitDesktopPinText(element, { scaleProperty, floor }, root) {
  // Each size is measured as soon as it is set. The reduced-motion stylesheet gives every element a
  // 0.01ms transition, which would ease even that one, so the size read back would be the old one.
  element.style.transitionProperty = 'none';
  element.style.removeProperty('font-size');
  delete element.dataset.pinTextFitted;
  // Hidden (a micro pin's status line) or not laid out yet: nothing to measure.
  if (!element.isConnected || !element.clientWidth || !isDesktopPinTextCut(element, root)) return;
  const style = window.getComputedStyle(element);
  const size = parseFloat(style.fontSize);
  if (!Number.isFinite(size) || size <= 0) return;
  const scale = parseFloat(style.getPropertyValue(scaleProperty)) || 1;
  const minimum = Math.min(size, Math.max(DESKTOP_PIN_FIT_MIN_FONT_PX, (size / scale) * floor));
  let next = size;
  for (let step = 0; step < DESKTOP_PIN_FIT_MAX_STEPS && next > minimum; step += 1) {
    next = Math.max(minimum, Math.floor(next * DESKTOP_PIN_FIT_STEP * 2) / 2);
    element.style.fontSize = `${next}px`;
    if (!isDesktopPinTextCut(element, root)) break;
  }
  if (next < size) element.dataset.pinTextFitted = 'true';
  else element.style.removeProperty('font-size');
}

function fitDesktopPinTexts(container) {
  if (!container?.querySelectorAll || typeof window === 'undefined') return;
  watchDesktopPinTexts(container);
  container.querySelectorAll('.control-item[data-desktop-pin]').forEach((root) => {
    for (const texts of DESKTOP_PIN_FITTED_TEXTS) {
      root.querySelectorAll(texts.selector).forEach((element) => {
        fitDesktopPinText(element, texts, root);
      });
    }
  });
}

// A pin's text changes between full draws too (a slider being dragged, a countdown), and its window
// takes a new size after the pin is drawn for it, so a pin is fitted again whenever its text or
// its size changes. Fitting only sets font sizes, which neither observer reports.
const desktopPinTextWatchers = new WeakMap();

function watchDesktopPinTexts(container) {
  if (container === document || desktopPinTextWatchers.has(container)) return;
  // A timer, not an animation frame: macOS holds back animation frames in a window other windows
  // cover, and a pin on the desktop often is, so its reading stayed fitted to its old size.
  let timer = 0;
  const refit = () => {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      if (container.isConnected) fitDesktopPinTexts(container);
    }, 0);
  };
  const mutations =
    typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          // Fitting the text straight away keeps a cut reading from being painted once.
          if (records.length) fitDesktopPinTexts(container);
        })
      : null;
  mutations?.observe(container, { childList: true, characterData: true, subtree: true });
  let lastSize = '';
  const sizes =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          const size = `${container.clientWidth}x${container.clientHeight}`;
          if (size === lastSize) return;
          lastSize = size;
          refit();
        })
      : null;
  sizes?.observe(container);
  desktopPinTextWatchers.set(container, { mutations, sizes });
}

// The pin's font swaps in after the first layout, and its names may be wider or narrower in it.
if (typeof document !== 'undefined' && typeof document.fonts?.addEventListener === 'function') {
  document.fonts.addEventListener('loadingdone', () => fitDesktopPinRows(document));
}

export { fitDesktopPinRows, fitDesktopPinTexts };
