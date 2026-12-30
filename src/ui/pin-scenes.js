/** Measure scene labels and report minimum pin bounds as content changes. */
import state from '../state.js';
import * as utils from '../utils.js';
import { entityIconMarkup, renderEntityIcon } from '../entity-icons.js';
import {
  DESKTOP_PIN_SCENE_DEFAULT_BOUNDS,
  getDesktopPinLayoutProfile,
  getDesktopPinSceneLayoutProfile,
  getDesktopPinSceneSizingMetrics,
  applyDesktopPinSceneSizing,
  createDesktopPinPanelRoot,
  syncDesktopPinPanelRootState,
} from './pin-layout.js';
import { getEntityDomain } from './entities.js';
import { stopDesktopPinEvent } from './pin-interactions.js';
import { toggleEntity } from './commands.js';

const desktopPinSceneMinSyncState = new Map();
const DESKTOP_PIN_SCENE_BASE_MIN_BOUNDS = { width: 97, height: 83 };

// Chinese, Japanese and Korean characters (and full-width forms) are set one em wide, where Latin
// text averages about 0.6em. A name of them has no spaces to break at; the line count breaks a token
// wider than the line anywhere, which is where such text may break.
const WIDE_CHARACTER_PATTERN =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;

function estimateDesktopPinSceneTokenWidth(token, fontSize) {
  if (!token) return fontSize * 0.35;
  let width = 0;
  for (const char of token) {
    if (char === ' ') {
      width += fontSize * 0.34;
    } else if (WIDE_CHARACTER_PATTERN.test(char)) {
      width += fontSize;
    } else if ('ilI1|'.includes(char)) {
      width += fontSize * 0.34;
    } else if ('mwMW@#%&'.includes(char)) {
      width += fontSize * 0.92;
    } else if ('-_.,:;/\\'.includes(char)) {
      width += fontSize * 0.42;
    } else {
      width += fontSize * 0.62;
    }
  }
  return width;
}

function estimateDesktopPinSceneLineCount(text, availableWidth, fontSize) {
  const safeWidth = Math.max(1, Number(availableWidth) || 1);
  const normalizedText = typeof text === 'string' ? text.trim() : '';
  if (!normalizedText) return 1;

  const words = normalizedText.split(/\s+/).filter(Boolean);
  if (!words.length) return 1;

  let lines = 1;
  let currentLineWidth = 0;
  const spaceWidth = estimateDesktopPinSceneTokenWidth(' ', fontSize);

  words.forEach((word) => {
    const wordWidth = estimateDesktopPinSceneTokenWidth(word, fontSize);
    if (wordWidth > safeWidth) {
      const estimatedChunks = Math.max(1, Math.ceil(wordWidth / safeWidth));
      lines += estimatedChunks - 1;
      currentLineWidth = wordWidth / estimatedChunks;
      return;
    }

    const nextWidth = currentLineWidth <= 0 ? wordWidth : currentLineWidth + spaceWidth + wordWidth;
    if (nextWidth > safeWidth) {
      lines += 1;
      currentLineWidth = wordWidth;
    } else {
      currentLineWidth = nextWidth;
    }
  });

  return Math.max(1, lines);
}

function estimateDesktopPinSceneRequiredHeight(width, height, text, domain = 'scene') {
  const metrics = getDesktopPinSceneSizingMetrics(width, height, domain, text);
  const labelWidth = Math.max(1, width - metrics.bodyPad * 2 - metrics.namePadX * 2);
  const lineCount = estimateDesktopPinSceneLineCount(text, labelWidth, metrics.nameFontSize);
  const nameHeight =
    lineCount * metrics.nameFontSize * metrics.nameLineHeight + metrics.namePadY * 2;
  const heroHeight = metrics.heroPad * 2 + metrics.emojiSize;
  return Math.ceil(metrics.bodyPad * 2 + metrics.bodyGap + nameHeight + heroHeight);
}

function doesDesktopPinSceneCandidateFit(root, width, height, domain = 'scene') {
  const nameText = root?.querySelector('.desktop-pin-scene-name')?.textContent || '';
  if (!root?.isConnected || !document?.body) {
    return height >= estimateDesktopPinSceneRequiredHeight(width, height, nameText, domain);
  }

  const measurementRoot = root.cloneNode(true);
  measurementRoot.style.position = 'fixed';
  measurementRoot.style.left = '-10000px';
  measurementRoot.style.top = '0';
  measurementRoot.style.visibility = 'hidden';
  measurementRoot.style.pointerEvents = 'none';
  measurementRoot.style.width = `${width}px`;
  measurementRoot.style.height = `${height}px`;
  measurementRoot.style.minWidth = `${width}px`;
  measurementRoot.style.minHeight = `${height}px`;
  measurementRoot.style.maxWidth = `${width}px`;
  measurementRoot.style.maxHeight = `${height}px`;
  measurementRoot.dataset.layout = (
    domain === 'scene'
      ? getDesktopPinSceneLayoutProfile(domain, { width, height })
      : getDesktopPinLayoutProfile(domain, { width, height })
  ).layout;
  applyDesktopPinSceneSizing(measurementRoot, width, height, domain);
  document.body.appendChild(measurementRoot);

  const measurementBody = measurementRoot.querySelector('.desktop-pin-scene-body');
  const name = measurementRoot.querySelector('.desktop-pin-scene-name');
  const canUseDomMetrics = measurementRoot.clientHeight > 0 && measurementRoot.clientWidth > 0;
  const fitsDom = canUseDomMetrics
    ? measurementRoot.scrollHeight <= measurementRoot.clientHeight + 1 &&
      measurementRoot.scrollWidth <= measurementRoot.clientWidth + 1 &&
      (!measurementBody || measurementBody.scrollHeight <= measurementBody.clientHeight + 1) &&
      (!name || name.scrollWidth <= name.clientWidth + 1)
    : false;
  measurementRoot.remove();

  if (canUseDomMetrics) {
    return fitsDom;
  }

  return height >= estimateDesktopPinSceneRequiredHeight(width, height, nameText, domain);
}

function measureDesktopPinSceneMinBounds(root, entity) {
  const entityId = entity?.entity_id || '';
  if (!root || !entityId || getEntityDomain(entityId) !== 'scene') {
    return null;
  }

  const baseWidth = DESKTOP_PIN_SCENE_BASE_MIN_BOUNDS.width;
  const baseHeight = DESKTOP_PIN_SCENE_BASE_MIN_BOUNDS.height;
  const maxWidth = DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.width;
  const maxHeight = 480;

  if (doesDesktopPinSceneCandidateFit(root, baseWidth, baseHeight, 'scene')) {
    return { width: baseWidth, height: baseHeight };
  }

  if (doesDesktopPinSceneCandidateFit(root, maxWidth, baseHeight, 'scene')) {
    let low = baseWidth;
    let high = maxWidth;
    let best = maxWidth;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (doesDesktopPinSceneCandidateFit(root, mid, baseHeight, 'scene')) {
        best = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }
    return { width: best, height: baseHeight };
  }

  let low = baseHeight;
  let high = Math.max(baseHeight, DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.height);
  while (high < maxHeight && !doesDesktopPinSceneCandidateFit(root, maxWidth, high, 'scene')) {
    high = Math.min(maxHeight, high + 24);
  }

  let bestHeight = high;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (doesDesktopPinSceneCandidateFit(root, maxWidth, mid, 'scene')) {
      bestHeight = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  return {
    width: maxWidth,
    height: Math.max(baseHeight, bestHeight),
  };
}

function scheduleDesktopPinSceneMinBoundsSync(root, entity) {
  const entityId = entity?.entity_id || '';
  if (!root || !entityId || getEntityDomain(entityId) !== 'scene') return;
  if (root.dataset.desktopPin !== 'true') return;
  if (!window?.electronAPI?.syncDesktopPinContentMinBounds) return;

  const nextSignature = JSON.stringify({
    name: utils.getEntityDisplayName(entity),
    width: window.innerWidth || DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.width,
    height: window.innerHeight || DESKTOP_PIN_SCENE_DEFAULT_BOUNDS.height,
    theme: state.CONFIG?.ui?.theme || 'auto',
    accent: state.CONFIG?.ui?.accent || 'original',
    background: state.CONFIG?.ui?.background || 'original',
    scale: state.CONFIG?.ui?.scale || 1,
  });
  const current = desktopPinSceneMinSyncState.get(entityId) || {};
  if (current.signature === nextSignature && current.pending) {
    return;
  }
  if (current.signature === nextSignature && current.lastSyncedBounds) {
    return;
  }
  if (current.rafId && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(current.rafId);
  }
  if (current.timeoutId) {
    clearTimeout(current.timeoutId);
  }

  const runSync = async () => {
    const latest = desktopPinSceneMinSyncState.get(entityId) || {};
    if (!root.isConnected || !root.closest('#desktop-pin-content')) {
      desktopPinSceneMinSyncState.set(entityId, {
        ...latest,
        pending: false,
        rafId: null,
        timeoutId: null,
      });
      return;
    }

    const minBounds = measureDesktopPinSceneMinBounds(root, entity);
    if (!minBounds) {
      desktopPinSceneMinSyncState.set(entityId, {
        ...latest,
        pending: false,
        rafId: null,
        timeoutId: null,
      });
      return;
    }

    try {
      // DOM measurements are CSS pixels, which is the 100% size main scales pin windows from.
      const result = await window.electronAPI.syncDesktopPinContentMinBounds(entityId, {
        width: Math.ceil(minBounds.width),
        height: Math.ceil(minBounds.height),
      });
      desktopPinSceneMinSyncState.set(entityId, {
        ...latest,
        pending: false,
        signature: nextSignature,
        rafId: null,
        timeoutId: null,
        lastSyncedBounds: result?.success ? minBounds : latest.lastSyncedBounds,
      });
    } catch (error) {
      console.error('Error syncing scene desktop pin minimum bounds:', error);
      desktopPinSceneMinSyncState.set(entityId, {
        ...latest,
        pending: false,
        signature: nextSignature,
        rafId: null,
        timeoutId: null,
      });
    }
  };

  let rafId = null;
  let timeoutId = null;
  const scheduleFrame = () => {
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        const secondRafId = requestAnimationFrame(() => {
          runSync();
        });
        const latest = desktopPinSceneMinSyncState.get(entityId) || {};
        desktopPinSceneMinSyncState.set(entityId, {
          ...latest,
          rafId: secondRafId,
          timeoutId: null,
        });
      });
      return;
    }
    timeoutId = setTimeout(() => {
      runSync();
    }, 0);
  };

  desktopPinSceneMinSyncState.set(entityId, {
    ...current,
    pending: true,
    signature: nextSignature,
    rafId,
    timeoutId,
  });
  scheduleFrame();
  const latest = desktopPinSceneMinSyncState.get(entityId) || {};
  desktopPinSceneMinSyncState.set(entityId, {
    ...latest,
    pending: true,
    signature: nextSignature,
    rafId,
    timeoutId,
  });
}

function createDesktopPinSceneControlElement(entity) {
  const domain = getEntityDomain(entity.entity_id);
  const layoutProfile =
    domain === 'scene'
      ? getDesktopPinSceneLayoutProfile(domain)
      : getDesktopPinLayoutProfile(domain);
  const root = createDesktopPinPanelRoot(entity, ['desktop-pin-scene-control'], {
    domain,
    state: entity.state,
  });
  root.dataset.layout = layoutProfile.layout;
  // The whole tile is the button, so it is reachable and runnable from the keyboard too.
  root.setAttribute('role', 'button');
  root.tabIndex = 0;
  root.setAttribute('aria-label', utils.getEntityDisplayName(entity));

  root.innerHTML = `
    <div class="desktop-pin-scene-shell">
      <div class="desktop-pin-scene-body">
        <div class="desktop-pin-scene-hero">
          <div class="desktop-pin-scene-emoji">${entityIconMarkup(entity)}</div>
        </div>
        <div class="desktop-pin-scene-name">${utils.escapeHtml(utils.getEntityDisplayName(entity))}</div>
      </div>
    </div>
  `;
  applyDesktopPinSceneSizing(root, layoutProfile.width, layoutProfile.height, domain);

  root.addEventListener(
    'click',
    (event) => {
      stopDesktopPinEvent(event, true);
      toggleEntity(state.STATES?.[entity.entity_id] || entity);
    },
    true
  );
  root.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    // A tile being arranged only moves; pointer-events: none does not stop the keyboard.
    if (document.body.classList.contains('desktop-pin-edit-mode')) return;
    stopDesktopPinEvent(event, true);
    // One press, one action, however long the key is held.
    if (event.repeat) return;
    toggleEntity(state.STATES?.[entity.entity_id] || entity);
  });

  scheduleDesktopPinSceneMinBoundsSync(root, entity);

  return root;
}

function updateExistingDesktopPinSceneControl(root, entity) {
  if (!root || !root.classList.contains('desktop-pin-scene-control') || !entity?.entity_id) {
    return false;
  }

  const domain = getEntityDomain(entity.entity_id);
  const layoutProfile =
    domain === 'scene'
      ? getDesktopPinSceneLayoutProfile(domain)
      : getDesktopPinLayoutProfile(domain);
  syncDesktopPinPanelRootState(root, entity, {
    domain,
  });

  const emoji = root.querySelector('.desktop-pin-scene-emoji');
  if (emoji) renderEntityIcon(emoji, entity);

  // The sizing reads the name, so it follows the name's update.
  const name = root.querySelector('.desktop-pin-scene-name');
  if (name) name.textContent = utils.getEntityDisplayName(entity);
  root.setAttribute('aria-label', utils.getEntityDisplayName(entity));
  applyDesktopPinSceneSizing(root, layoutProfile.width, layoutProfile.height, domain);

  scheduleDesktopPinSceneMinBoundsSync(root, entity);

  return true;
}

export { createDesktopPinSceneControlElement, updateExistingDesktopPinSceneControl };
