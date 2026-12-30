import companionPermissions from './companion-permissions.cjs';
import log from './logger.js';

const PROTOCOL_VERSION = 1;
const HEARTBEAT_INTERVAL_MS = 60 * 1000;
// A session that fails to start is tried again after these waits, the last one repeating. Home
// Assistant answers unknown_command for a while after a restart, before a custom integration has
// registered its commands, and without a retry the desktop stayed unregistered until the socket
// dropped again.
const SESSION_RETRY_DELAYS_MS = Object.freeze([15 * 1000, 60 * 1000, 5 * 60 * 1000]);
// Most people never install the integration, and for them Home Assistant answers unknown_command
// however long it waits. Once the waits above have run out, such a session is looked at this
// rarely: it only has to catch an integration installed while the app runs.
const INTEGRATION_MISSING_RETRY_MS = 30 * 60 * 1000;
// After a layout upload fails, the next try waits this long, doubling, up to the cap.
const SNAPSHOT_REJECTION_BACKOFF_MS = 2 * 60 * 1000;
const SNAPSHOT_REJECTION_MAX_BACKOFF_MS = 30 * 60 * 1000;
// The only answers that say the layout itself is wrong, so that sending it again could not change
// the result: Home Assistant's schema check ("too large", a field it does not accept). Every other
// failure (a timeout, a dropped socket, "desktop_unavailable" while the session is still being
// set up, "integration_not_loaded" during a reload) says nothing about the layout, and the same
// layout is sent again once the wait is over.
const SNAPSHOT_INVALID_CODES = new Set(['invalid_format']);
// What the integration answers a report, an acknowledgement or a layout from a desktop it no
// longer has a companion session for on this connection: the integration was reloaded or is
// still loading, the desktop was removed from its device page, or another copy of the app took
// the session with the same desktop ID. Home Assistant sends nothing when a subscription ends on
// its side, so the heartbeat's report is how the app finds out, and it registers again.
const SESSION_LOST_CODES = new Set(['desktop_unavailable', 'integration_not_loaded']);
// A session lost again within this long of being set up counts as a loss in a row. The first
// loss is recovered at once; losses in a row wait like a failed session, and past
// MAX_QUICK_SESSION_LOSSES the app stops taking the session back more than every half hour, so
// two copies of the app with the same desktop ID do not take it from each other every minute.
const QUICK_SESSION_LOSS_MS = 10 * 60 * 1000;
const MAX_QUICK_SESSION_LOSSES = 3;
const MAX_COMMAND_HISTORY = 100;
// A command carries the time Home Assistant gave it up at, and this computer reads its own clock
// against it. A clock that runs ahead (an unsynchronised VM, a dual-boot RTC offset) would refuse
// every command, so a command is still run this long after its time. A command that waited
// minutes for a desktop that was offline is still left out. The price is that a show, hide or
// apply_profile Home Assistant already gave up on can still run for these two minutes.
const COMMAND_CLOCK_SKEW_MS = 2 * 60 * 1000;
const ALLOWED_ACTIONS = new Set([
  'show',
  'hide',
  'toggle',
  'switch_page',
  'apply_profile',
  'show_popup',
  ...Object.keys(companionPermissions.commandPermissions),
]);
const SESSION_ENDED_RESULT = Object.freeze({
  status: 'failed',
  error: 'Companion session ended before command execution',
});

function boundedString(value, maximum = 128) {
  return typeof value === 'string' ? value.trim().slice(0, maximum) : '';
}

const METRIC_KEYS = ['cpu_usage', 'memory_usage', 'disk_usage'];
const SENSOR_KEYS = [...METRIC_KEYS, 'active_app'];
const BASIC_PRESENCE_STATE_KEYS = Object.freeze([
  'screen_locked',
  'user_active',
  'on_battery',
  'suspended',
  'idle_seconds',
]);
const EXTENDED_PRESENCE_STATE_KEYS = Object.freeze([
  'battery_level',
  'battery_charging',
  'mic_active',
  'camera_active',
]);
const PC_PRESENCE_STATE_KEYS = Object.freeze([
  ...BASIC_PRESENCE_STATE_KEYS,
  ...EXTENDED_PRESENCE_STATE_KEYS,
]);

function hasPresenceFields(state) {
  return (
    !!state &&
    PC_PRESENCE_STATE_KEYS.some((key) => Object.prototype.hasOwnProperty.call(state, key))
  );
}

function hasBasicPresenceFields(state) {
  return (
    !!state &&
    BASIC_PRESENCE_STATE_KEYS.some((key) => Object.prototype.hasOwnProperty.call(state, key))
  );
}

function hasExtendedPresenceFields(state) {
  return (
    !!state &&
    EXTENDED_PRESENCE_STATE_KEYS.some((key) => Object.prototype.hasOwnProperty.call(state, key))
  );
}

function normalizeState(
  value,
  {
    includePresence = true,
    includeExtendedPresence = includePresence,
    includeSensors = includePresence,
  } = {}
) {
  const state = {};
  if (typeof value?.visible === 'boolean') state.visible = value.visible;
  const currentPage = boundedString(value?.current_page ?? value?.currentPage);
  if (currentPage) state.current_page = currentPage;
  const activeProfileId = boundedString(value?.active_profile_id ?? value?.activeProfileId, 64);
  if (activeProfileId) state.active_profile_id = activeProfileId;
  const profileRevision = Number(value?.profile_revision ?? value?.profileRevision);
  if (Number.isInteger(profileRevision) && profileRevision >= 0) {
    state.profile_revision = profileRevision;
  }
  for (const key of ['window_width', 'window_height']) {
    const size = Number(value?.[key]);
    if (Number.isInteger(size) && size >= 100 && size <= 10000) state[key] = size;
  }
  if (includeSensors) {
    for (const key of METRIC_KEYS) {
      const percent = value?.[key];
      if (Number.isInteger(percent) && percent >= 0 && percent <= 100) state[key] = percent;
    }
    const name = boundedString(value?.active_app);
    if (name) state.active_app = name;
  }
  if (includePresence) {
    for (const key of ['screen_locked', 'user_active', 'on_battery', 'suspended']) {
      if (typeof value?.[key] === 'boolean') state[key] = value[key];
    }
    const rawIdle = value?.idle_seconds;
    if (typeof rawIdle !== 'boolean' && rawIdle !== null && rawIdle !== '') {
      const idleSeconds = Number(rawIdle);
      if (Number.isInteger(idleSeconds) && idleSeconds >= 0 && idleSeconds <= 8640000) {
        state.idle_seconds = idleSeconds;
      }
    }
    if (includeExtendedPresence) {
      const rawBatteryLevel = value?.battery_level;
      if (
        typeof rawBatteryLevel === 'number' &&
        Number.isInteger(rawBatteryLevel) &&
        rawBatteryLevel >= 0 &&
        rawBatteryLevel <= 100
      ) {
        state.battery_level = rawBatteryLevel;
      }
      for (const key of ['battery_charging', 'mic_active', 'camera_active']) {
        if (typeof value?.[key] === 'boolean') state[key] = value[key];
      }
    }
  }
  return state;
}

// Home Assistant answers commands from an integration that is not installed with unknown_command.
function isUnknownCommand(error) {
  return error?.code === 'unknown_command';
}

function isSessionLost(error) {
  return SESSION_LOST_CODES.has(error?.code);
}

function toRequestError(error, fallbackMessage) {
  if (error instanceof Error) return error;
  const requestError = new Error(error?.message || fallbackMessage);
  requestError.code = error?.code || 'desktop_companion_request_failed';
  return requestError;
}

function assertSuccessfulResponse(response, fallbackMessage) {
  if (response?.success === false) {
    const error = new Error(response?.error?.message || fallbackMessage);
    error.code = response?.error?.code || 'desktop_companion_request_failed';
    throw error;
  }
  return response?.result;
}

class DesktopCompanionClient {
  constructor({
    websocket,
    getRegistration,
    getState,
    getConfigDocument = null,
    executeCommand,
    heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
    sessionRetryDelaysMs = SESSION_RETRY_DELAYS_MS,
    integrationMissingRetryMs = INTEGRATION_MISSING_RETRY_MS,
    logger = log,
  }) {
    this.websocket = websocket;
    this.getRegistration = getRegistration;
    this.getState = getState;
    this.getConfigDocument = getConfigDocument;
    this.lastConfigSnapshot = null;
    this.executeCommand = executeCommand;
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.sessionRetryDelaysMs = sessionRetryDelaysMs;
    this.integrationMissingRetryMs = integrationMissingRetryMs;
    this.log = logger;
    this.started = false;
    // Set when Home Assistant does not know the companion commands; cleared on each new session so
    // an integration installed or updated in the meantime is picked up after a reconnect.
    this.integrationMissing = false;
    // Said once per connection: a session retried every few minutes would repeat it.
    this.integrationMissingLogged = false;
    this.snapshotUnsupported = false;
    this.sensorFieldsUnsupported = false;
    this.presenceFieldsUnsupported = false;
    this.extendedPresenceFieldsUnsupported = false;
    // The layout Home Assistant declared invalid, so it is not uploaded again every heartbeat while
    // it is unchanged, and how many failures in a row there were, of any kind.
    this.rejectedConfigSnapshot = null;
    this.snapshotRejections = 0;
    this.snapshotRetryAt = 0;
    this.sessionRetryTimer = null;
    this.sessionRetryAttempt = 0;
    this.lastSessionFailure = '';
    // When the current session was set up, and how many sessions in a row Home Assistant ended
    // soon after that (see QUICK_SESSION_LOSS_MS).
    this.sessionStartedAt = 0;
    this.quickSessionLosses = 0;
    this.generation = 0;
    this.unsubscribeCommands = null;
    this.heartbeatTimer = null;
    this.commandResults = new Map();
    this.pendingCommands = new Map();
    this.commandQueue = Promise.resolve();
    this._handleSocketMessage = (message) => {
      if (message?.type === 'auth_ok') void this.initializeSession();
      if (message?.type === 'auth_invalid') this.resetSession();
    };
    this._handleSocketClose = () => this.resetSession();
  }

  start() {
    if (this.started) return;
    this.started = true;
    this.websocket.on('message', this._handleSocketMessage);
    this.websocket.on('close', this._handleSocketClose);
    if (this.websocket.isConnected?.()) void this.initializeSession();
  }

  stop() {
    if (!this.started) return;
    this.started = false;
    this.websocket.removeListener('message', this._handleSocketMessage);
    this.websocket.removeListener('close', this._handleSocketClose);
    this.resetSession();
  }

  // Registers again on the open connection. The registration names what this computer can report,
  // so a setting that changes it (sharing computer presence) takes effect now, not at the next
  // reconnect.
  restartSession() {
    if (!this.started) return;
    this.resetSession();
    this.sensorFieldsUnsupported = false;
    this.presenceFieldsUnsupported = false;
    this.extendedPresenceFieldsUnsupported = false;
    if (this.websocket.isConnected?.()) void this.initializeSession();
  }

  resetSession() {
    this.generation += 1;
    // Commands still waiting for their turn belong to the ended session. Forget them so a
    // redelivery in the next session runs fresh; the queue tail stays so a command that is
    // already executing still finishes before the next session's commands start.
    this.pendingCommands.clear();
    this.lastConfigSnapshot = null;
    this.clearSessionRetry();
    this.sessionRetryAttempt = 0;
    this.integrationMissingLogged = false;
    this.lastSessionFailure = '';
    if (this.unsubscribeCommands) {
      this.unsubscribeCommands();
      this.unsubscribeCommands = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  clearSessionRetry() {
    if (this.sessionRetryTimer) {
      clearTimeout(this.sessionRetryTimer);
      this.sessionRetryTimer = null;
    }
  }

  // Tries the session again after a wait that grows to a few minutes. Tied to the session that
  // failed: a socket that closed or authenticated again in the meantime starts its own.
  scheduleSessionRetry(generation, { integrationMissing = false } = {}) {
    if (!this.started || generation !== this.generation) return;
    this.clearSessionRetry();
    const delays = this.sessionRetryDelaysMs;
    // The integration may still be loading, so it gets the same short waits as any other failure
    // first; a session that stays "unknown command" past them is retried far less often.
    const delay =
      integrationMissing && this.sessionRetryAttempt >= delays.length
        ? this.integrationMissingRetryMs
        : delays[Math.min(this.sessionRetryAttempt, delays.length - 1)];
    this.sessionRetryAttempt += 1;
    this.sessionRetryTimer = setTimeout(() => {
      this.sessionRetryTimer = null;
      if (generation === this.generation) void this.initializeSession({ retry: true });
    }, delay);
  }

  isCurrentSession(generation) {
    return this.started && generation === this.generation && this.websocket.isConnected?.();
  }

  // Without the optional integration every report is refused. Say so once, then stop asking.
  noteIntegrationMissing() {
    this.integrationMissing = true;
    if (this.integrationMissingLogged) return;
    this.integrationMissingLogged = true;
    this.log.info(
      'HA Desktop Widget Companion integration is not installed in Home Assistant; companion updates are off for this connection.'
    );
  }

  async initializeSession({ retry = false } = {}) {
    if (!this.started || !this.websocket.isConnected?.()) return false;
    const generation = ++this.generation;
    this.clearSessionRetry();
    if (!retry) {
      // A connection of its own, not a retry of one that failed: start the waits and the
      // once-per-connection notices over.
      this.sessionRetryAttempt = 0;
      this.integrationMissingLogged = false;
      this.lastSessionFailure = '';
      this.quickSessionLosses = 0;
    }
    this.sessionStartedAt = 0;
    // A replacement socket can authenticate without a close event, so this is also a new session.
    this.pendingCommands.clear();
    this.lastConfigSnapshot = null;
    this.rejectedConfigSnapshot = null;
    this.snapshotRejections = 0;
    this.snapshotRetryAt = 0;
    this.integrationMissing = false;
    this.snapshotUnsupported = false;
    this.sensorFieldsUnsupported = false;
    this.presenceFieldsUnsupported = false;
    this.extendedPresenceFieldsUnsupported = false;
    if (this.unsubscribeCommands) {
      this.unsubscribeCommands();
      this.unsubscribeCommands = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    try {
      const registration = await this.getRegistration();
      if (!this.isCurrentSession(generation) || !registration?.desktop_id) return false;

      const infoResult = assertSuccessfulResponse(
        await this.websocket.request({ type: 'ha_desktop_widget/get_info' }),
        'HA Desktop Widget integration is unavailable'
      );
      if (!this.isCurrentSession(generation)) return false;
      if (Number(infoResult?.protocol_version) !== PROTOCOL_VERSION) {
        throw new Error(
          `Unsupported HA Desktop Widget protocol ${infoResult?.protocol_version ?? 'unknown'}`
        );
      }

      assertSuccessfulResponse(
        await this.websocket.request({
          type: 'ha_desktop_widget/register_device',
          ...registration,
          protocol_version: PROTOCOL_VERSION,
        }),
        'Desktop registration failed'
      );
      if (!this.isCurrentSession(generation)) return false;

      // Home Assistant can refuse the subscription (the integration is reloading, or the
      // registration has not reached it yet). Without this wait the session counted as set up,
      // and show, hide and apply_profile stayed dead until the socket dropped.
      await this.subscribeCommands(registration.desktop_id, generation);
      if (!this.isCurrentSession(generation)) return false;
      await this.reportState(registration.desktop_id, null, { settingUp: true });
      if (!this.isCurrentSession(generation)) return false;
      await this.reportConfigSnapshot(registration.desktop_id, { settingUp: true });
      if (!this.isCurrentSession(generation)) return false;
      this.heartbeatTimer = setInterval(() => {
        // Home Assistant stopped knowing the commands mid-session (the integration was reloaded):
        // register again rather than staying silent until the socket drops.
        if (this.integrationMissing) {
          void this.initializeSession({ retry: true });
          return;
        }
        void this.reportState(registration.desktop_id);
        void this.reportConfigSnapshot(registration.desktop_id);
      }, this.heartbeatIntervalMs);
      this.sessionRetryAttempt = 0;
      this.lastSessionFailure = '';
      this.sessionStartedAt = Date.now();
      this.log.info('Registered this desktop with HA Desktop Widget Companion');
      return true;
    } catch (error) {
      if (this.started && generation === this.generation) {
        const integrationMissing = isUnknownCommand(error);
        if (integrationMissing) {
          this.noteIntegrationMissing();
        } else {
          // The same refusal on every retry would fill the log; say it again only if it changes.
          const reason = String(error?.message || error);
          if (reason !== this.lastSessionFailure) {
            this.log.warn('HA Desktop Widget Companion session failed:', reason);
          }
          this.lastSessionFailure = reason;
        }
        this.scheduleSessionRetry(generation, { integrationMissing });
      }
      return false;
    }
  }

  // Subscribes to this desktop's commands and resolves once Home Assistant accepts, or rejects with
  // its refusal so the session is tried again.
  subscribeCommands(desktopId, generation) {
    return new Promise((resolve, reject) => {
      let settled = false;
      this.unsubscribeCommands = this.websocket.subscribeMessage(
        { type: 'ha_desktop_widget/subscribe_commands', desktop_id: desktopId },
        (command) =>
          this.isCurrentSession(generation)
            ? this.handleCommand(desktopId, command)
            : Promise.resolve(),
        {
          onResult: (outcome) => {
            if (settled) return;
            settled = true;
            if (outcome?.success) resolve();
            else reject(toRequestError(outcome?.error, 'Desktop command subscription failed'));
          },
        }
      );
    });
  }

  // Home Assistant no longer has this desktop's companion session (see SESSION_LOST_CODES): set it
  // up again. Only the session that found out acts, once: everything still running for it is
  // left behind.
  recoverLostSession(generation, error) {
    if (!this.isCurrentSession(generation)) return;
    const next = ++this.generation;
    const reason = String(error?.message || error);
    // A session that was still being set up counts as lost soon after it started.
    const quick =
      this.sessionStartedAt === 0 || Date.now() - this.sessionStartedAt < QUICK_SESSION_LOSS_MS;
    this.quickSessionLosses = quick ? this.quickSessionLosses + 1 : 1;
    this.sessionStartedAt = 0;
    this.clearSessionRetry();
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.quickSessionLosses === 1) {
      this.log.info(
        "Home Assistant ended this desktop's companion session; registering again:",
        reason
      );
      void this.initializeSession({ retry: true });
      return;
    }
    let delay;
    if (this.quickSessionLosses > MAX_QUICK_SESSION_LOSSES) {
      if (this.quickSessionLosses === MAX_QUICK_SESSION_LOSSES + 1) {
        this.log.warn(
          "Home Assistant keeps ending this desktop's companion session soon after it starts. " +
            'Another copy of the app may be using the same desktop ID; trying again every 30 minutes.'
        );
      }
      delay = this.integrationMissingRetryMs;
    } else {
      const delays = this.sessionRetryDelaysMs;
      delay = delays[Math.min(this.quickSessionLosses - 2, delays.length - 1)];
    }
    this.sessionRetryTimer = setTimeout(() => {
      this.sessionRetryTimer = null;
      if (next === this.generation) void this.initializeSession({ retry: true });
    }, delay);
  }

  // A report from outside (the window was shown or hidden, a page was switched) is only sent once
  // a session is set up. While one is being set up, or is waiting to be tried again, Home
  // Assistant refuses such a report as having no session, and that refusal used to count as one
  // more lost session: it cancelled the pending retry and lengthened the wait each time, up to
  // 30 minutes after a few clicks. Setting a session up ends with both reports anyway.
  hasSession() {
    return this.sessionStartedAt !== 0;
  }

  async reportState(desktopId = null, explicitState = null, { settingUp = false } = {}) {
    if (!this.started || this.integrationMissing || !this.websocket.isConnected?.()) return false;
    if (!settingUp && !this.hasSession()) return false;
    const generation = this.generation;
    const registration = desktopId ? null : await this.getRegistration();
    const resolvedDesktopId = boundedString(desktopId || registration?.desktop_id);
    if (!this.isCurrentSession(generation) || !resolvedDesktopId) return false;
    let rawState = null;
    let sentState = null;
    try {
      rawState = explicitState || (await this.getState());
      sentState = normalizeState(rawState, {
        includeSensors: !this.sensorFieldsUnsupported,
        includePresence: !this.presenceFieldsUnsupported,
        includeExtendedPresence:
          !this.presenceFieldsUnsupported && !this.extendedPresenceFieldsUnsupported,
      });
      if (!this.isCurrentSession(generation)) return false;
      assertSuccessfulResponse(
        await this.websocket.request({
          type: 'ha_desktop_widget/report_state',
          desktop_id: resolvedDesktopId,
          state: sentState,
        }),
        'Desktop state report failed'
      );
      return this.isCurrentSession(generation);
    } catch (error) {
      if (!this.isCurrentSession(generation)) return false;
      if (
        error?.code === 'invalid_format' &&
        SENSOR_KEYS.some((key) => sentState?.[key] !== undefined)
      ) {
        this.sensorFieldsUnsupported = true;
        this.log.info('Companion rejected optional computer sensors. Retrying without them.');
        return this.reportState(resolvedDesktopId, rawState, { settingUp });
      }
      let fallbackError = error;

      if (
        fallbackError?.code === 'invalid_format' &&
        !this.extendedPresenceFieldsUnsupported &&
        hasExtendedPresenceFields(sentState)
      ) {
        this.extendedPresenceFieldsUnsupported = true;
        const basicState = normalizeState(rawState, {
          includePresence: true,
          includeExtendedPresence: false,
          includeSensors: false,
        });
        if (hasBasicPresenceFields(basicState)) {
          this.log.info(
            'The HA Desktop Widget Companion integration does not accept extended PC sensor fields yet; reporting basic presence fields only.'
          );
          try {
            assertSuccessfulResponse(
              await this.websocket.request({
                type: 'ha_desktop_widget/report_state',
                desktop_id: resolvedDesktopId,
                state: basicState,
              }),
              'Desktop state report failed'
            );
            return this.isCurrentSession(generation);
          } catch (basicError) {
            if (!this.isCurrentSession(generation)) return false;
            fallbackError = basicError;
          }
        }
      }

      if (
        fallbackError?.code === 'invalid_format' &&
        !this.presenceFieldsUnsupported &&
        hasPresenceFields(sentState)
      ) {
        this.presenceFieldsUnsupported = true;
        this.extendedPresenceFieldsUnsupported = true;
        this.log.info(
          'The HA Desktop Widget Companion integration does not accept computer presence fields yet; reporting widget state only.'
        );
        try {
          const fallbackState = normalizeState(rawState, { includePresence: false });
          assertSuccessfulResponse(
            await this.websocket.request({
              type: 'ha_desktop_widget/report_state',
              desktop_id: resolvedDesktopId,
              state: fallbackState,
            }),
            'Desktop state report failed'
          );
          return this.isCurrentSession(generation);
        } catch (widgetOnlyError) {
          if (!this.isCurrentSession(generation)) return false;
          if (isUnknownCommand(widgetOnlyError)) this.noteIntegrationMissing();
          else if (isSessionLost(widgetOnlyError)) {
            this.recoverLostSession(generation, widgetOnlyError);
          } else {
            this.log.warn(
              'Failed to report desktop companion state:',
              widgetOnlyError?.message || widgetOnlyError
            );
          }
          return false;
        }
      }

      if (isUnknownCommand(fallbackError)) this.noteIntegrationMissing();
      else if (isSessionLost(fallbackError)) this.recoverLostSession(generation, fallbackError);
      else {
        this.log.warn(
          'Failed to report desktop companion state:',
          fallbackError?.message || fallbackError
        );
      }
      return false;
    }
  }

  async reportConfigSnapshot(desktopId = null, { settingUp = false } = {}) {
    if (!this.started || this.integrationMissing || this.snapshotUnsupported) return false;
    if (!this.websocket.isConnected?.()) return false;
    if (!settingUp && !this.hasSession()) return false;
    if (typeof this.getConfigDocument !== 'function') return false;
    const generation = this.generation;
    const registration = desktopId ? null : await this.getRegistration();
    const resolvedDesktopId = boundedString(desktopId || registration?.desktop_id);
    if (!this.isCurrentSession(generation) || !resolvedDesktopId) return false;
    let serialized = null;
    try {
      const document = await this.getConfigDocument();
      if (!this.isCurrentSession(generation) || !document || typeof document !== 'object')
        return false;
      serialized = JSON.stringify(document);
      if (serialized === this.lastConfigSnapshot) return true;
      // Home Assistant declared exactly this layout invalid (too large, or a schema it does not
      // accept), and sending it again could not change the answer. A changed layout is tried again,
      // but not before the wait after the last failure is over.
      if (serialized === this.rejectedConfigSnapshot) return false;
      if (this.snapshotRejections > 0 && Date.now() < this.snapshotRetryAt) return false;
      assertSuccessfulResponse(
        await this.websocket.request({
          type: 'ha_desktop_widget/put_config_snapshot',
          desktop_id: resolvedDesktopId,
          document,
        }),
        'Desktop layout snapshot failed'
      );
      if (!this.isCurrentSession(generation)) return false;
      this.lastConfigSnapshot = serialized;
      this.rejectedConfigSnapshot = null;
      this.snapshotRejections = 0;
      return true;
    } catch (error) {
      if (!this.isCurrentSession(generation)) return false;
      // Older companion integrations do not know this command; stay quiet after the first
      // refusal instead of warning on every heartbeat and layout change.
      if (isUnknownCommand(error)) {
        this.snapshotUnsupported = true;
        this.log.info('The HA Desktop Widget Companion integration does not store layouts.');
        return false;
      }
      // Says nothing about the layout: the session is gone, and the next one sends it again.
      if (isSessionLost(error)) {
        this.recoverLostSession(generation, error);
        return false;
      }
      this.snapshotRejections += 1;
      this.snapshotRetryAt =
        Date.now() +
        Math.min(
          SNAPSHOT_REJECTION_BACKOFF_MS * 2 ** (this.snapshotRejections - 1),
          SNAPSHOT_REJECTION_MAX_BACKOFF_MS
        );
      // A timeout or a session that was not ready yet leaves the same layout worth another try
      // after the wait; only an answer that blames the layout stops it for good.
      if (SNAPSHOT_INVALID_CODES.has(error?.code)) this.rejectedConfigSnapshot = serialized;
      this.log.warn('Desktop layout snapshot was not accepted:', error?.message || error);
      return false;
    }
  }

  rememberCommandResult(commandId, result) {
    // Redeliveries can arrive after sharing was revoked. Never cache app names or metrics.
    if (result.state) {
      result = { ...result, state: normalizeState(result.state, { includeSensors: false }) };
    }
    this.commandResults.set(commandId, result);
    while (this.commandResults.size > MAX_COMMAND_HISTORY) {
      this.commandResults.delete(this.commandResults.keys().next().value);
    }
  }

  async acknowledge(desktopId, commandId, result, generation = this.generation) {
    const payload = {
      type: 'ha_desktop_widget/ack_command',
      desktop_id: desktopId,
      command_id: commandId,
      status: result.status,
    };
    if (result.error) payload.error = boundedString(result.error, 512);
    if (result.state) {
      payload.state = normalizeState(result.state, {
        includeSensors: !this.sensorFieldsUnsupported,
        includePresence: !this.presenceFieldsUnsupported,
        includeExtendedPresence:
          !this.presenceFieldsUnsupported && !this.extendedPresenceFieldsUnsupported,
      });
    }
    try {
      assertSuccessfulResponse(
        await this.websocket.request(payload),
        'Desktop command acknowledgement failed'
      );
    } catch (error) {
      if (isSessionLost(error)) this.recoverLostSession(generation, error);
      else
        this.log.warn('Failed to acknowledge desktop companion command:', error?.message || error);
    }
  }

  async handleCommand(desktopId, command) {
    const commandId = boundedString(command?.command_id, 64);
    if (!commandId) return;
    const key = JSON.stringify([desktopId, commandId]);
    const generation = this.generation;
    const previousResult = this.commandResults.get(key);
    if (previousResult) {
      await this.acknowledge(desktopId, commandId, previousResult, generation);
      return;
    }

    let pending = this.pendingCommands.get(key);
    if (!pending) {
      // Serialize distinct commands so page/profile/visibility changes retain delivery order.
      // The result is cached inside the chain, before the queue advances, so a redelivery queued
      // behind a command that was already running when its session ended reuses that result.
      pending = this.commandQueue.then(async () => {
        if (generation !== this.generation) return SESSION_ENDED_RESULT;
        const cached = this.commandResults.get(key);
        if (cached) return cached;
        const executed = await this.executeReceivedCommand(command);
        this.rememberCommandResult(key, executed);
        return executed;
      });
      this.pendingCommands.set(key, pending);
      this.commandQueue = pending.then(
        () => undefined,
        () => undefined
      );
    }
    const result = await pending;
    if (this.pendingCommands.get(key) === pending) this.pendingCommands.delete(key);
    if (generation === this.generation) {
      await this.acknowledge(desktopId, commandId, result, generation);
    }
  }

  async executeReceivedCommand(command) {
    const action = boundedString(command?.action, 64);

    let result;
    const expiresAt = Date.parse(command?.expires_at || '');
    if (!Number.isFinite(expiresAt) || expiresAt + COMMAND_CLOCK_SKEW_MS <= Date.now()) {
      result = { status: 'failed', error: 'Command expired before it reached the desktop' };
    } else if (Number(command?.protocol_version) !== PROTOCOL_VERSION) {
      result = { status: 'failed', error: 'Unsupported desktop command protocol' };
    } else if (!ALLOWED_ACTIONS.has(action)) {
      result = { status: 'failed', error: 'Unsupported desktop command action' };
    } else {
      try {
        const state = normalizeState(
          await this.executeCommand({ action, payload: command?.payload || {} })
        );
        result = { status: 'completed', state };
      } catch (error) {
        result = {
          status: 'failed',
          error: boundedString(error?.message || 'Desktop command failed', 512),
        };
      }
    }

    return result;
  }
}

export {
  ALLOWED_ACTIONS,
  BASIC_PRESENCE_STATE_KEYS,
  COMMAND_CLOCK_SKEW_MS,
  DesktopCompanionClient,
  EXTENDED_PRESENCE_STATE_KEYS,
  HEARTBEAT_INTERVAL_MS,
  PC_PRESENCE_STATE_KEYS,
  PROTOCOL_VERSION,
  normalizeState,
};
