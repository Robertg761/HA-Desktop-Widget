// A quiet hours time ("22:00") as minutes after midnight, or NaN when it is not one.
function parseQuietTime(value) {
  if (!/^\d{2}:\d{2}$/.test(value || '')) return NaN;
  const hours = Number(value.slice(0, 2));
  const minutes = Number(value.slice(3));
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : NaN;
}

// The start and end of quiet hours in minutes, or null when they are off or cannot be used.
function getQuietWindow(quietHours) {
  const start = parseQuietTime(quietHours?.start);
  const end = parseQuietTime(quietHours?.end);
  if (!quietHours?.enabled || !Number.isFinite(start) || !Number.isFinite(end) || start === end)
    return null;
  return { start, end };
}

// The local weekday a matching window started on, or null outside the window.
// For an overnight schedule the part before the end belongs to yesterday.
/**
 * @param {import('../types/ha').QuietHours | null | undefined} schedule
 * @param {Date} date
 * @returns {number | null}
 */
function localWindowStartDay(schedule, date) {
  const hours = getQuietWindow(schedule);
  if (!hours) return null;
  const { start, end } = hours;
  const minute = date.getHours() * 60 + date.getMinutes();
  if (start > end && minute < end) return (date.getDay() + 6) % 7;
  return minute >= start && (start > end || minute < end) ? date.getDay() : null;
}

function inQuietHours(quietHours, date = new Date()) {
  return localWindowStartDay(quietHours, date) !== null;
}

// The first time after `after` (epoch ms) that the local clock reads `minutes` after midnight.
function nextLocalTime(minutes, after) {
  const date = new Date(after);
  date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  if (date.getTime() <= after) {
    date.setDate(date.getDate() + 1);
    date.setHours(Math.floor(minutes / 60), minutes % 60, 0, 0);
  }
  return date.getTime();
}

/**
 * The quiet hours an alert held at `at` (epoch ms) fell in: when they end, and when the next ones
 * start. Null when the rule has no quiet hours (they were turned off, or the rule is gone since).
 * @returns {{ end: number, nextStart: number } | null}
 */
function getQuietHoursAfter(quietHours, at) {
  const hours = getQuietWindow(quietHours);
  if (!hours || !Number.isFinite(at)) return null;
  const end = nextLocalTime(hours.end, at);
  return { end, nextStart: nextLocalTime(hours.start, end) };
}

/**
 * A state as Home Assistant spells it. People type "Not home" or "Armed Away", Home Assistant says
 * `not_home` and `armed_away`; case, spaces and underscores are not what an alert is about.
 */
/**
 * @param {unknown} value
 */
function normalizeAlertState(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '_');
}

// The states each kind of entity reports, for the Specific State suggestions. Home Assistant's own
// words, not what a tile shows ("Locked" is the lock state `locked`).
const DOMAIN_STATES = {
  binary_sensor: ['on', 'off'],
  light: ['on', 'off'],
  switch: ['on', 'off'],
  input_boolean: ['on', 'off'],
  fan: ['on', 'off'],
  automation: ['on', 'off'],
  update: ['on', 'off'],
  lock: ['locked', 'unlocked', 'locking', 'unlocking', 'jammed', 'open', 'opening'],
  cover: ['open', 'closed', 'opening', 'closing'],
  alarm_control_panel: [
    'disarmed',
    'armed_home',
    'armed_away',
    'armed_night',
    'armed_vacation',
    'armed_custom_bypass',
    'pending',
    'arming',
    'disarming',
    'triggered',
  ],
  person: ['home', 'not_home'],
  device_tracker: ['home', 'not_home'],
  media_player: ['playing', 'paused', 'idle', 'standby', 'buffering', 'on', 'off'],
  climate: ['off', 'heat', 'cool', 'heat_cool', 'auto', 'dry', 'fan_only'],
  vacuum: ['cleaning', 'docked', 'returning', 'paused', 'idle', 'error'],
  timer: ['idle', 'active', 'paused'],
  sun: ['above_horizon', 'below_horizon'],
};

/**
 * The states worth offering as a target for an entity: what it reports now, the choices it lists
 * itself (a select's options, a thermostat's hvac_modes), its kind's usual states, and the two an
 * offline alert needs. Each once, in that order.
 */
function getAlertStateSuggestions(entity) {
  if (!entity?.entity_id) return ['unavailable', 'unknown'];
  const domain = entity.entity_id.split('.')[0];
  const attributes = entity.attributes || {};
  const own = [attributes.options, attributes.hvac_modes].flatMap((list) =>
    Array.isArray(list) ? list : []
  );
  const suggestions = [entity.state, ...own, ...(DOMAIN_STATES[domain] || [])]
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim());
  return [...new Set([...suggestions, 'unavailable', 'unknown'])];
}

// Entities without a reading report these. They say nothing about a threshold or a target, so those
// rules ignore them, unless the rule names that very state ("tell me when it goes offline").
const NO_READING_STATES = new Set(['unknown', 'unavailable']);

// A State Change rule also tells about an entity that goes unavailable or unknown (unless its
// "Notify when unavailable" switch is off). A device that drops off Wi-Fi and returns, over and over,
// would turn that into spam, so two limits apply on top of the rule's own duration and cooldown:
// the entity must stay without a reading this long before anyone is told, and one entity is told
// about at most once per interval, however often it goes and comes back. The Alerts dialog says
// both in its help text.
const UNAVAILABLE_GRACE_MS = 30 * 1000;
const UNAVAILABLE_NOTIFY_INTERVAL_MS = 15 * 60 * 1000;

const hasReading = (value) =>
  value !== null && value !== undefined && !NO_READING_STATES.has(value);

// Whether `rule` tells about an entity whose record shows it offline, which only a State Change rule
// whose switch is not off does.
const tellsOutage = (rule, record) =>
  !!rule?.onStateChange &&
  rule.notifyOnUnavailable !== false &&
  NO_READING_STATES.has(record.previous);

function isUsableState(rule, value) {
  if (value === null || value === undefined) return false;
  if (!NO_READING_STATES.has(value)) return true;
  return !!rule && (!!rule.onStateChange || matchesTargetState(rule, value));
}

// An entity without a reading has not left a Specific State or threshold condition, unless the rule
// names that very state: a lamp that drops off Wi-Fi for a second, or every entity while Home
// Assistant restarts, is still on as far as anyone knows. So the outage keeps a match already told
// about, and the entity coming back in the same condition is not news. (A State Change rule judges
// an outage against its last real reading instead.)
const outageLeavesMatch = (rule, value) =>
  !!rule && !rule.onStateChange && NO_READING_STATES.has(value) && !matchesTargetState(rule, value);

// A rule about the entity going offline. For it, unavailable and unknown are one outage: Home
// Assistant restarting flips an entity from one to the other, and that must not start its wait over.
const watchesOutage = (rule) =>
  !!rule?.onSpecificState && NO_READING_STATES.has(normalizeAlertState(rule.targetState));

const disarm = (record) => {
  clearTimeout(record.timer);
  record.timer = null;
  record.matched = false;
  record.interrupted = false;
};

// A duration still being waited out when the entity goes offline, or the connection drops, starts
// over once the entity is back: nobody can say the condition held in between.
const stopWaiting = (record) => {
  if (!record.timer) return;
  disarm(record);
  record.interrupted = true;
};

// A Specific State or threshold rule whose entity is back from an outage with `value`. When the
// condition held before the outage and holds again, and no wait was cut short by it, the condition
// held through it as far as anyone knows, so it is not news: it counts as known, whether it was told
// about or has held since the widget started. A wait that was cut short is left to start over.
const heldThroughOutage = (rule, record, value) => {
  const interrupted = record.interrupted;
  record.interrupted = false;
  if (interrupted || !matchesAlert(rule, record.lastReal) || !matchesAlert(rule, value))
    return false;
  record.matched = true;
  return true;
};

function matchesTargetState(rule, value) {
  const target = normalizeAlertState(rule.targetState);
  return !!rule.onSpecificState && !!target && normalizeAlertState(value) === target;
}

function matchesAlert(rule, value) {
  if (rule.onNumericThreshold) {
    if (value === null || value === undefined || String(value).trim() === '') return false;
    const number = Number(value);
    if (
      rule.threshold === null ||
      rule.threshold === undefined ||
      String(rule.threshold).trim() === ''
    )
      return false;
    const threshold = Number(rule.threshold);
    if (!Number.isFinite(number) || !Number.isFinite(threshold)) return false;
    return rule.comparison === 'below' ? number < threshold : number > threshold;
  }
  return matchesTargetState(rule, value);
}

/**
 * Whether a held alert is still true now: `entity` is still in the state a State Change rule saw it
 * change to, or still meets a Specific State or threshold rule. `held` is its recent alerts entry,
 * whose `state` is the raw state it was held for. A rule that is gone is judged by that state.
 */
function isHeldAlertStillTrue(rule, held, entity) {
  if (!entity || typeof held?.state !== 'string') return false;
  if (rule && !rule.onStateChange) return matchesAlert(rule, entity.state);
  return entity.state === held.state;
}

/**
 * Watches entities against the alert rules. `notify` tells about an alert; `hold`, when given, is
 * handed an alert that went off during its rule's quiet hours instead, with the same arguments, so
 * it can be listed and summarized when they end (the quiet hours summary). Holding follows the
 * rule's cooldown and the outage limit as telling does, counted apart from it, so a night of
 * holding never delays the first alert after quiet hours.
 */
function createAlertEvaluator({ getConfig, notify, hold, isSnoozed, now = () => Date.now() }) {
  const records = new Map();
  let enabled;
  const makeRecord = (id, entity) => {
    const rule = getConfig()?.alerts?.[id];
    return {
      previous: entity?.state,
      // The last real reading, for a State Change rule to judge an entity that comes back from an
      // outage: it is only a change if it came back as something else.
      lastReal: hasReading(entity?.state) ? entity.state : undefined,
      // A Specific State or threshold condition that already holds when the rule starts watching
      // (the widget starts, connects to another server, or the rule is saved) is known, not news:
      // only the entity coming into it is. Otherwise the first update of any kind (a sensor's next
      // tick, a lamp's brightness) announced a condition that had held all along, which an
      // outage in between did not.
      matched: !!rule && !rule.onStateChange && !!entity && matchesAlert(rule, entity.state),
      signature: JSON.stringify(rule),
    };
  };
  const reset = (states = {}) => {
    records.forEach((record) => clearTimeout(record.timer));
    records.clear();
    enabled = !!getConfig()?.enabled;
    Object.entries(states).forEach(([id, entity]) => records.set(id, makeRecord(id, entity)));
  };
  // A dropped socket must not forget cooldowns or already-notified conditions, or every
  // reconnect would repeat the alert. Only pending duration timers are cancelled; those records
  // are re-evaluated from the state snapshot once the connection returns.
  const suspend = () => {
    records.forEach((record) => {
      if (!record.timer) return;
      stopWaiting(record);
      record.resume = true;
    });
  };
  // `held` names entities whose state in `states` the widget is holding itself (favorites kept
  // through a reconnect, and those it later marked unavailable): Home Assistant has not reported
  // them, so they are neither news nor the end of a condition, and their records wait for a real
  // report.
  const reconcile = (states = {}, { held = [] } = {}) => {
    const heldIds = new Set(held);
    if (enabled !== !!getConfig()?.enabled) {
      reset(states);
      return;
    }
    // Keep timers and cooldowns for unchanged rules across ordinary config saves.
    for (const id of new Set([...records.keys(), ...Object.keys(states)])) {
      const record = records.get(id);
      const rule = getConfig()?.alerts?.[id];
      if (!record || record.signature !== JSON.stringify(rule)) {
        clearTimeout(record?.timer);
        const fresh = makeRecord(id, states[id]);
        if (record) {
          // An edited rule starts over, but when an entity was last told about is not part of the
          // rule: saving it again must not open the fifteen-minute limit to a flapping device.
          fresh.lastNotified = record.lastNotified;
          fresh.lastOutageNotified = record.lastOutageNotified;
          fresh.lastHeld = record.lastHeld;
          fresh.lastOutageHeld = record.lastOutageHeld;
          if (fresh.lastReal === undefined) fresh.lastReal = record.lastReal;
          // An outage still waiting to be told about starts its wait over, as after a reconnect:
          // the entity is offline and no state change will bring it up again.
          if (record.outagePending && (record.timer || record.resume) && tellsOutage(rule, fresh))
            fresh.resume = true;
          // So does a Specific State or threshold condition still being waited out, or whose wait
          // an outage or a dropped connection cut short: it is news nobody has been told yet, not
          // a condition already known.
          else if (
            rule &&
            !rule.onStateChange &&
            !record.outagePending &&
            (record.timer || record.resume || record.interrupted)
          ) {
            fresh.matched = false;
            fresh.interrupted = true;
            fresh.resume = true;
          }
        }
        records.set(id, fresh);
      }
    }
    // The reconnect snapshot arrives without state_changed events, so a condition that is still
    // true has to be re-armed here or its duration timer would never restart.
    records.forEach((record, id) => {
      if (heldIds.has(id)) return;
      const value = states[id]?.state;
      const rule = getConfig()?.alerts?.[id];
      if (record.resume) {
        delete record.resume;
        // Only an outage's waiting period can be pending while the entity has no reading. It starts
        // over, so an entity that stays offline through a reconnect is still told about.
        if (tellsOutage(rule, record) && NO_READING_STATES.has(value)) {
          record.previous = value;
          record.matched = true;
          arm(id, record, rule, record.lastReal, true);
        } else if (states[id]) check(id, value);
        return;
      }
      // The snapshot is what Home Assistant says now. A condition that ended while disconnected
      // is disarmed; one that came about, or that is back from an outage, is judged below as its
      // state change would have been; anything else becomes the new baseline. Cooldowns and
      // matches already told about are kept throughout.
      if (outageLeavesMatch(rule, value)) {
        if (!watchesOutage(rule)) stopWaiting(record);
      } else if (
        !isUsableState(rule, value) ||
        (rule?.onStateChange ? value !== record.previous : !matchesAlert(rule || {}, value))
      )
        disarm(record);
      else if (
        rule &&
        !rule.onStateChange &&
        (!record.matched || (NO_READING_STATES.has(record.previous) && hasReading(value)))
      ) {
        // A condition that came about while disconnected (a door opened while the computer slept,
        // or Home Assistant restarted), or an entity back from an outage, with no state change to
        // say so. It is judged as that state change would have been: news starts its wait now, and
        // a condition already told about that held through the outage stays told.
        check(id, value);
        return;
      }
      record.previous = value;
      if (hasReading(value)) record.lastReal = value;
    });
  };
  // Tells about `rule` once its waiting period is over, unless a cooldown says no; in quiet hours
  // the alert is held instead.
  // `outage` is news of an entity gone offline, which has a waiting period and a limit of its own.
  const arm = (id, record, rule, previous, outage = false) => {
    // This wait, or this news, replaces any wait that was cut short.
    record.interrupted = false;
    const signature = JSON.stringify(rule);
    const fire = () => {
      record.timer = null;
      const current = getConfig();
      if (!current?.enabled || signature !== JSON.stringify(current.alerts?.[id])) return;
      if (typeof isSnoozed === 'function' && isSnoozed(id, now())) return;
      const cooldown = Math.max(0, Number(rule.cooldownSeconds) || 0) * 1000;
      // Held alerts keep their own times, so the limits hold within the night and within the day.
      const quiet = inQuietHours(rule.quietHours, new Date(now()));
      const last = quiet ? 'lastHeld' : 'lastNotified';
      const lastOutage = quiet ? 'lastOutageHeld' : 'lastOutageNotified';
      if (
        (quiet && typeof hold !== 'function') ||
        (record[last] !== undefined && now() - record[last] < cooldown) ||
        (outage &&
          record[lastOutage] !== undefined &&
          now() - record[lastOutage] < UNAVAILABLE_NOTIFY_INTERVAL_MS)
      )
        return;
      record[last] = now();
      if (outage) record[lastOutage] = record[last];
      (quiet ? hold : notify)(id, previous, record.previous, rule);
    };
    let delay = Math.min(86400, Math.max(0, Number(rule.durationSeconds) || 0)) * 1000;
    if (outage) delay = Math.max(delay, UNAVAILABLE_GRACE_MS);
    if (delay) {
      record.timer = setTimeout(fire, delay);
      record.outagePending = outage;
    } else fire();
  };
  const check = (id, value) => {
    const config = getConfig();
    const rule = config?.alerts?.[id];
    const record = records.get(id) || makeRecord(id);
    records.set(id, record);
    if (!config?.enabled || !rule) {
      clearTimeout(record.timer);
      return;
    }
    let previous = record.previous;
    record.previous = value;
    if (outageLeavesMatch(rule, value)) {
      if (!watchesOutage(rule)) stopWaiting(record);
      return;
    }
    const offline = !!rule.onStateChange && NO_READING_STATES.has(value);
    if (rule.onStateChange && NO_READING_STATES.has(previous)) {
      // Unavailable to unknown, or back, is the same outage: its waiting period, or the news
      // already given, stands.
      if (offline) return;
      // Back from an outage. News of it that was still waiting is moot, and the entity is judged
      // against the last real reading: a lamp that was on and is on again has not changed.
      disarm(record);
      previous = record.lastReal;
    } else if (
      NO_READING_STATES.has(previous) &&
      hasReading(value) &&
      heldThroughOutage(rule, record, value)
    ) {
      record.lastReal = value;
      return;
    }
    if (hasReading(value)) record.lastReal = value;
    const changed = previous !== undefined && previous !== value;
    const valid = isUsableState(rule, value);
    const silenced = offline && rule.notifyOnUnavailable === false;
    const matched =
      valid && !silenced && (rule.onStateChange ? changed : matchesAlert(rule, value));
    if (rule.onStateChange ? changed || !valid : !matched) disarm(record);
    if (!matched || record.matched) return;
    record.matched = true;
    arm(id, record, rule, previous, offline);
  };
  return { check, reset, reconcile, suspend };
}

export {
  UNAVAILABLE_GRACE_MS,
  UNAVAILABLE_NOTIFY_INTERVAL_MS,
  getQuietHoursAfter,
  localWindowStartDay,
  inQuietHours,
  isHeldAlertStillTrue,
  matchesAlert,
  normalizeAlertState,
  getAlertStateSuggestions,
  createAlertEvaluator,
};
