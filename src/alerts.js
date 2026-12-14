import state from './state.js';
import configStore from './config-store.js';
import { createAlertEvaluator } from './alert-rules.js';
import { showToast } from './dialogs.js';
import {
  getEntityDisplayName,
  getEntityDisplayState,
  getEntityIcon,
  isTimerLikeSensor,
} from './utils.js';
import { formatClockTime, formatStateName } from './format.js';
import { formatNumber, t } from './i18n.js';
import { getConnectionIdentity } from './connection.js';
import alertPopup from './alert-popup.cjs';
import alertSnooze, { DEFAULT_ALERT_SNOOZE_MS } from './alert-snooze.js';
import recentAlerts, { recentAlertsKey } from './recent-alerts.js';
import { createQuietHoursSummary, quietHoursSummaryKey } from './quiet-hours-summary.js';
import { openRecentAlerts } from './notifications.js';

const { getAlertPopupAction, normalizeAlertPopupConfig } = alertPopup;

// The attributes that decide how a state reads (its unit, precision and kind). The rest, such as a
// light's brightness, describe the entity now rather than the state the alert is about.
const ALERT_STATE_ATTRIBUTES = [
  'device_class',
  'has_time',
  'state_class',
  'step',
  'suggested_display_precision',
  'temperature_unit',
  'unit_of_measurement',
];

// A raw Home Assistant state as the tiles and the palette show it: translated names ("Open",
// "Away"), numbers in the user's format at the sensor's precision, with their unit.
function formatAlertState(entityId, value) {
  const entity = state.STATES?.[entityId];
  // A timer's state is its run state; the countdown belongs to the entity as it is now.
  if (!entity || entityId.startsWith('timer.') || isTimerLikeSensor(entity)) {
    return formatStateName(value);
  }
  const attributes = {};
  ALERT_STATE_ATTRIBUTES.forEach((name) => {
    if (entity.attributes?.[name] !== undefined) attributes[name] = entity.attributes[name];
  });
  return getEntityDisplayState({ ...entity, state: value, attributes });
}

// An alert's words: the entity's name, its states as the widget shows them, and the message.
function describeAlert(entityId, previousState, newState, rule) {
  const name = getEntityDisplayName(state.STATES[entityId]);
  const states = {
    previousState: formatAlertState(entityId, previousState),
    newState: formatAlertState(entityId, newState),
  };
  const message = rule.onStateChange
    ? t('{{name}} changed from {{previousState}} to {{newState}}', { name, ...states })
    : t('{{name}} is now {{newState}}', { name, newState: states.newState });
  return { name, states, message };
}

const evaluator = createAlertEvaluator({
  getConfig: () => state.CONFIG?.entityAlerts,
  isSnoozed: (entityId, timestamp) => alertSnooze.isSnoozed(entityId, timestamp),
  // An alert in its rule's quiet hours is only listed, for the quiet hours summary to tell about.
  hold: (entityId, previousState, newState, rule) => {
    const { message } = describeAlert(entityId, previousState, newState, rule);
    recentAlerts.record({ entityId, message, state: newState, held: true });
  },
  notify: (entityId, previousState, newState, rule) => {
    const { name, states, message } = describeAlert(entityId, previousState, newState, rule);
    // Every alert that goes off is listed in the bell's Alerts tab, however it was shown.
    recentAlerts.record({ entityId, message, state: newState });
    const popup = normalizeAlertPopupConfig(rule.popup);
    if (popup?.enabled) {
      // The card names the entity in its title, so its text says only what happened.
      const detail = rule.onStateChange
        ? t('Changed from {{previousState}} to {{newState}}', states)
        : t('Now {{newState}}', { newState: states.newState });
      showEntityAlertPopup({ entityId, name, message, detail, popup });
      return;
    }
    showEntityAlert(message, entityId);
  },
});

// Some short words need a different translation per context ("Open" the action is not the state).
function translateInContext(key, fallback) {
  const label = t(key);
  return label === key ? fallback : label;
}

// An entity's own colour from Tile settings, which its card and buttons wear as its tile does.
function getTileColor(entityId) {
  const color = state.CONFIG?.quickAccessTileOptions?.[entityId]?.color;
  return typeof color === 'string' ? color : '';
}

/**
 * The buttons a card offers, from the entities the rule chose as they are now: a lock that is
 * already unlocked offers Lock. An entity that is gone or offline offers nothing and is left out.
 */
function getAlertPopupButtons(popup) {
  return popup.actions
    .map((actionEntityId) => {
      const entity = state.STATES?.[actionEntityId];
      const action = getAlertPopupAction(entity);
      if (!action) return null;
      return {
        ...action,
        label: action.context
          ? translateInContext(action.context, t(action.label))
          : t(action.label),
        name: getEntityDisplayName(entity),
        color: getTileColor(actionEntityId),
      };
    })
    .filter(Boolean);
}

// The rule's camera while Home Assistant has it. A camera that was removed or is offline would only
// show "Preview unavailable", so the card goes without one and stays short.
function getAlertPopupCamera(popup) {
  const camera = popup.camera && state.STATES?.[popup.camera];
  if (!camera || camera.state === 'unavailable') return '';
  return popup.camera;
}

/**
 * Opens the rule's pop-up card. A card that cannot open (an older main process, or the window
 * failed) is replaced by the system notification, so the alert is never lost. The toast in the
 * widget is shown either way, as for every alert.
 */
function showEntityAlertPopup({ entityId, name, message, detail, popup, preview = false }) {
  const fallBack = () => showDesktopAlert(message, entityId);
  try {
    showToast(message, 'info', 4000);
    if (typeof window.electronAPI?.showAlertPopup !== 'function') {
      fallBack();
      return;
    }
    const entity = state.STATES?.[entityId];
    Promise.resolve(
      window.electronAPI.showAlertPopup({
        entityId,
        title: name,
        message: detail,
        icon: entity
          ? {
              state: entity.state,
              attributes: {
                icon: entity.attributes?.icon,
                device_class: entity.attributes?.device_class,
              },
            }
          : null,
        camera: getAlertPopupCamera(popup),
        color: getTileColor(entityId),
        actions: getAlertPopupButtons(popup),
        seconds: popup.seconds,
        at: Date.now(),
        ...(preview ? { preview: true } : {}),
      })
    )
      .then((result) => {
        if (result?.success === false) {
          console.error('Alert pop-up was not shown:', result.error);
          fallBack();
        }
      })
      .catch((error) => {
        console.error('Error showing alert pop-up:', error);
        fallBack();
      });
  } catch (error) {
    console.error('Error showing alert pop-up:', error);
    fallBack();
  }
}

// How many held alerts the summary names; the rest are counted.
const QUIET_HOURS_SUMMARY_LINES = 3;
const QUIET_HOURS_SUMMARY_CHECK_MS = 60 * 1000;

// One line about a group of held alerts for one entity: still true, or what happened and when.
function describeHeldAlertGroup({ entityId, latest, count, stillTrue }) {
  const entity = state.STATES?.[entityId];
  if (stillTrue) {
    return t('{{name}} is still {{state}}', {
      name: getEntityDisplayName(entity),
      state: formatAlertState(entityId, entity.state),
    });
  }
  const time = formatClockTime(new Date(latest.at));
  return count > 1
    ? t('{{message}}, {{count}} times, last at {{time}}', {
        message: latest.message,
        count: formatNumber(count),
        time,
      })
    : t('{{message}} at {{time}}', { message: latest.message, time });
}

const showHeldAlerts = () => {
  try {
    openRecentAlerts({ held: true });
  } catch (error) {
    console.error('Error opening recent alerts:', error);
  }
};

/**
 * The quiet hours summary: a system notification (when notifications are allowed) and a toast,
 * both opening recent alerts at the held ones. Pop-up cards are never opened for held alerts.
 */
function showQuietHoursSummary({ count, groups }) {
  const title =
    count === 1
      ? t('1 alert during quiet hours')
      : t('{{count}} alerts during quiet hours', { count: formatNumber(count) });
  const lines = groups.slice(0, QUIET_HOURS_SUMMARY_LINES).map(describeHeldAlertGroup);
  if (groups.length > QUIET_HOURS_SUMMARY_LINES) {
    lines.push(
      t('And {{count}} more', { count: formatNumber(groups.length - QUIET_HOURS_SUMMARY_LINES) })
    );
  }
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const notification = new Notification(title, {
        body: lines.join('\n'),
        tag: 'ha-quiet-hours-summary',
        requireInteraction: false,
      });
      notification.onclick = () => {
        Promise.resolve(window.electronAPI?.showWindow?.())
          .catch((error) => console.error('Error showing widget from summary:', error))
          .finally(showHeldAlerts);
      };
    }
  } catch (error) {
    console.error('Error showing quiet hours summary:', error);
  }
  showToast(title, 'info', 10000, {
    detail: lines.join('\n'),
    actions: [{ id: 'show-held-alerts', label: t('Show alerts'), onClick: showHeldAlerts }],
  });
}

const quietHoursSummary = createQuietHoursSummary({
  recentAlerts,
  getRules: () => state.CONFIG?.entityAlerts?.alerts,
  getStates: () => state.STATES,
  show: showQuietHoursSummary,
  getStorageKey: () => quietHoursSummaryKey(recentAlertsKey(state.CONFIG)),
});

let quietHoursSummaryTimer = null;

// Checks for a due summary now and every minute, while connected and alerts are on: whether a held
// alert is still true is read from the entities as they are, which a dropped connection cannot say.
function checkQuietHoursSummary() {
  try {
    if (!state.CONFIG?.entityAlerts?.enabled) return;
    quietHoursSummary.check();
  } catch (error) {
    console.error('Error checking the quiet hours summary:', error);
  }
}

/**
 * Starts the quiet hours summary's checks. Called once Home Assistant's states have arrived, never
 * from a config change alone: a summary judged against states from before a dropped connection
 * could call a closed door still open. A dropped connection stops it.
 */
function startQuietHoursSummary() {
  clearInterval(quietHoursSummaryTimer);
  quietHoursSummaryTimer = setInterval(checkQuietHoursSummary, QUIET_HOURS_SUMMARY_CHECK_MS);
  checkQuietHoursSummary();
}

function stopQuietHoursSummary() {
  clearInterval(quietHoursSummaryTimer);
  quietHoursSummaryTimer = null;
}

let alertConnection = null;
/**
 * Starts the alert rules on the current states, or brings them up to date after a config save or
 * a reconnect, keeping waits and cooldowns.
 * @param {Object} [options]
 * @param {string[]} [options.held] Entities whose state the widget holds itself rather than Home
 *   Assistant reported (see haSession.keptFavoriteIds); they are not judged.
 */
function initializeEntityAlerts({ held = [] } = {}) {
  // Keyed on the connection identity rather than the raw token: a routine OAuth token refresh
  // must not cancel pending duration alerts or forget cooldowns.
  const connection = getConnectionIdentity(state.CONFIG);
  if (connection !== alertConnection) {
    evaluator.reset(state.STATES || {});
    alertConnection = connection;
  } else {
    evaluator.reconcile(state.STATES || {}, { held });
  }
}

function suspendEntityAlerts() {
  evaluator.suspend();
  stopQuietHoursSummary();
}

function resetEntityAlerts() {
  alertConnection = null;
  evaluator.reset();
  stopQuietHoursSummary();
}

function checkEntityAlerts(entityId, newState) {
  try {
    evaluator.check(entityId, newState);
  } catch (error) {
    console.error('Error checking entity alerts:', error);
  }
}

const NOTIFICATION_ICON_SIZE = 64;
// The same stack as the entity icons in the window: MDI glyphs first, then the platform's emoji.
const NOTIFICATION_ICON_FONT =
  '"Material Design Icons", "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
// Home Assistant's own icons are MDI code points, which sit in Unicode's private-use areas: no
// font but MDI draws them, so they need that font loaded.
const PRIVATE_USE_GLYPH = /[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/u;
const NOTIFICATION_MDI_FONT = '16px "Material Design Icons"';

/**
 * Whether `glyph` can be drawn right now. MDI is a web font, and a page loads one only when some
 * text uses it; a canvas never starts that. Drawn before the window has shown an MDI icon, a code
 * point comes out in a fallback font, and a fallback's empty box has pixels like any glyph, so the
 * check for "something was drawn" cannot catch it. Emoji need no web font.
 */
function iconFontReady(glyph) {
  if (!PRIVATE_USE_GLYPH.test(glyph)) return true;
  try {
    return document.fonts?.check?.(NOTIFICATION_MDI_FONT, glyph) === true;
  } catch {
    return false;
  }
}

/**
 * A promise for the icon font when `glyph` needs it and it is not loaded yet, otherwise null. The
 * font file is local, so this settles at once; a failed load leaves the app icon on the notification.
 */
function loadIconFont(glyph) {
  if (!glyph || iconFontReady(glyph)) return null;
  try {
    return document.fonts?.load?.(NOTIFICATION_MDI_FONT, glyph) || null;
  } catch {
    return null;
  }
}

/**
 * A desktop notification's icon is a URL, never a character, so an entity's glyph (an emoji, or a
 * Material Design Icons code point) is drawn to a small image: white on a dark disc, which reads on
 * a light or a dark notification. Returns undefined when nothing could be drawn (no canvas, or a
 * font that has not loaded), and the notification then carries the app's own icon.
 */
function renderNotificationIcon(glyph) {
  try {
    if (!glyph || typeof document === 'undefined' || !iconFontReady(glyph)) return undefined;
    const size = NOTIFICATION_ICON_SIZE;
    const glyphCanvas = document.createElement('canvas');
    glyphCanvas.width = size;
    glyphCanvas.height = size;
    const glyphContext = glyphCanvas.getContext('2d');
    if (!glyphContext) return undefined;
    glyphContext.font = `${Math.round(size * 0.56)}px ${NOTIFICATION_ICON_FONT}`;
    glyphContext.fillStyle = '#ffffff';
    glyphContext.textAlign = 'center';
    glyphContext.textBaseline = 'middle';
    glyphContext.fillText(glyph, size / 2, size / 2 + size * 0.03);
    const pixels = glyphContext.getImageData(0, 0, size, size).data;
    let drawn = false;
    for (let index = 3; index < pixels.length; index += 4) {
      if (pixels[index] > 0) {
        drawn = true;
        break;
      }
    }
    if (!drawn) return undefined;

    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.fillStyle = '#2b3445';
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
    context.fill();
    context.drawImage(glyphCanvas, 0, 0);
    const url = canvas.toDataURL('image/png');
    return typeof url === 'string' && url.startsWith('data:image/png') ? url : undefined;
  } catch {
    return undefined;
  }
}

function showDesktopNotification(message, entityId, glyph) {
  try {
    const icon = renderNotificationIcon(glyph);
    const notification = new Notification(t('Home Assistant alert'), {
      body: message,
      ...(icon ? { icon } : {}),
      tag: `ha-alert-${entityId}`,
      requireInteraction: false,
    });
    notification.onclick = () => {
      window.electronAPI?.showWindow?.().catch((error) => {
        console.error('Error showing widget from alert:', error);
      });
    };
  } catch (error) {
    console.error('Error showing entity alert:', error);
  }
}

// The system notification for an alert, when notifications are allowed.
function showDesktopAlert(message, entityId) {
  try {
    if (Notification.permission !== 'granted') return;
    // An entity that is gone has no glyph to draw; its notification keeps the app icon.
    const entity = state.STATES[entityId];
    const glyph = entity ? getEntityIcon(entity) : '';
    const show = () => showDesktopNotification(message, entityId, glyph);
    // Only the notification waits for the icon font, and only the first time; the toast does not.
    const fontLoad = loadIconFont(glyph);
    if (fontLoad) fontLoad.then(show, show);
    else show();
  } catch (error) {
    console.error('Error showing entity alert:', error);
  }
}

function showEntityAlert(message, entityId) {
  try {
    showDesktopAlert(message, entityId);
    showToast(message, 'info', 4000);
  } catch (error) {
    console.error('Error showing entity alert:', error);
  }
}

async function toggleAlerts(enabled) {
  try {
    const result = await window.electronAPI.toggleAlerts(enabled);
    if (result.success) {
      // Main saved the switch; the config here says so too.
      if (state.CONFIG?.entityAlerts) {
        void configStore.update(
          (config) => {
            if (config.entityAlerts) config.entityAlerts.enabled = enabled;
          },
          { persist: false }
        );
      }
      // Only the rules stop. The quiet hours summary's timer is started when Home Assistant
      // sends its states and by nothing else, so stopping it here would leave it stopped after
      // the switch is turned back on; it does nothing while alerts are off anyway.
      if (!enabled) evaluator.suspend();
      showToast(
        enabled ? t('Entity alerts enabled') : t('Entity alerts disabled'),
        'success',
        2000
      );
      return true;
    }
    showToast(result?.error || t('Error toggling alerts'), 'error', 3000);
  } catch (error) {
    console.error('Error toggling alerts:', error);
    showToast(t('Error toggling alerts'), 'error', 2000);
  }
  return false;
}

function requestNotificationPermission() {
  try {
    if (Notification.permission === 'default') {
      Notification.requestPermission().then((permission) => {
        if (permission === 'granted') {
          showToast(t('Notifications enabled'), 'success', 2000);
        } else {
          showToast(t('Notifications disabled'), 'warning', 2000);
        }
      });
    }
  } catch (error) {
    console.error('Error requesting notification permission:', error);
  }
}

function snoozeAlertRule(entityId, durationMs = DEFAULT_ALERT_SNOOZE_MS) {
  if (!entityId) return 0;
  const until = alertSnooze.snooze(entityId, durationMs);
  if (!until) return 0;
  const entity = state.STATES?.[entityId];
  const name = entity ? getEntityDisplayName(entity) : entityId;
  showToast(t('Snoozed alerts for {{name}} for 1 hour', { name }), 'info', 3000);
  return until;
}

function clearAlertRuleSnooze(entityId) {
  if (!entityId) return false;
  const cleared = alertSnooze.clear(entityId);
  if (!cleared) return false;
  const entity = state.STATES?.[entityId];
  const name = entity ? getEntityDisplayName(entity) : entityId;
  showToast(t('Resumed alerts for {{name}}', { name }), 'info', 2500);
  return true;
}

/**
 * Fires a live preview of an alert rule (either its pop-up card or a desktop notification + toast)
 * without adding an entry to recent alert history.
 */
function previewAlertRule(entityId, ruleDraft = {}) {
  if (!entityId) return false;
  const entity = state.STATES?.[entityId];
  const name = entity ? getEntityDisplayName(entity) : entityId;
  const currentState = entity?.state ?? 'on';
  const sampleState =
    ruleDraft?.onSpecificState && ruleDraft?.targetState
      ? ruleDraft.targetState
      : ruleDraft?.onNumericThreshold &&
          ruleDraft?.threshold !== '' &&
          ruleDraft?.threshold !== undefined &&
          ruleDraft?.threshold !== null
        ? String(ruleDraft.threshold)
        : currentState;
  const formattedState = formatAlertState(entityId, sampleState);
  const previewPrefix = t('Test alert');
  const message = `${previewPrefix}: ${t('{{name}} is now {{newState}}', {
    name,
    newState: formattedState,
  })}`;
  const popup = normalizeAlertPopupConfig(ruleDraft?.popup);
  if (popup?.enabled) {
    const detail = `${previewPrefix} · ${t('Now {{newState}}', { newState: formattedState })}`;
    showEntityAlertPopup({ entityId, name, message, detail, popup, preview: true });
    return true;
  }
  showEntityAlert(message, entityId);
  return true;
}

export {
  startQuietHoursSummary,
  suspendEntityAlerts,
  resetEntityAlerts,
  initializeEntityAlerts,
  checkEntityAlerts,
  toggleAlerts,
  requestNotificationPermission,
  snoozeAlertRule,
  clearAlertRuleSnooze,
  previewAlertRule,
};
