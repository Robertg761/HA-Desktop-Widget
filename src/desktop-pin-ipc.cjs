const HOME_ASSISTANT_TOKEN_PLACEHOLDER = 'YOUR_LONG_LIVED_ACCESS_TOKEN';
const HOME_ASSISTANT_URL_PLACEHOLDERS = new Set(['YOUR_HOME_ASSISTANT_URL', 'HOME_ASSISTANT_URL']);
const DESKTOP_PIN_ALLOWED_ACTIONS = new Set([
  'camera-signal',
  'focus-main',
  'open-details',
  'open-in-home-assistant',
  'show-context-menu',
  'service-call',
]);
// A pin may ask the main window to open an entity's details only for the family whose control is
// that: a camera pin's Expand button opens the full viewer there.
const DESKTOP_PIN_OPEN_DETAILS_DOMAINS = new Set(['camera']);

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function cloneJsonObject(value) {
  if (!isPlainObject(value)) return {};
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return {};
  }
}

function createDesktopPinRendererConfig(inputConfig) {
  const source = isPlainObject(inputConfig) ? inputConfig : {};
  const homeAssistant = isPlainObject(source.homeAssistant) ? source.homeAssistant : {};
  const url = typeof homeAssistant.url === 'string' ? homeAssistant.url.trim() : '';

  return {
    homeAssistant: url ? { url } : {},
    ui: cloneJsonObject(source.ui),
    opacity: Number.isFinite(Number(source.opacity)) ? Number(source.opacity) : 1,
    frostedGlass: source.frostedGlass === true,
    customEntityNames: cloneJsonObject(source.customEntityNames),
    customEntityIcons: cloneJsonObject(source.customEntityIcons),
    // Tile settings carry the pin's own text size and icon choice (#264).
    quickAccessTileOptions: cloneJsonObject(source.quickAccessTileOptions),
  };
}

// Home Assistant's unit_system is a flat map of measurement -> unit string ({ temperature: '°F',
// wind_speed: 'mph', ... }). Keep just those strings so nothing else crosses to the pin windows.
function normalizeHaUnitSystem(value) {
  if (!isPlainObject(value)) return null;
  const normalized = {};
  for (const [key, unit] of Object.entries(value)) {
    if (typeof unit === 'string' && unit.length <= 32) normalized[key] = unit;
  }
  return Object.keys(normalized).length > 0 ? normalized : null;
}

/**
 * @param {import('../types/ha').WidgetConfig | null} inputConfig
 * @param {{secureStoragePending?: boolean, runtimeState?: unknown}} [options]
 */
function createDesktopPinConnectionState(
  inputConfig,
  { secureStoragePending = false, runtimeState } = {}
) {
  const source = isPlainObject(inputConfig) ? inputConfig : {};
  const homeAssistant = isPlainObject(source.homeAssistant) ? source.homeAssistant : {};
  const url = typeof homeAssistant.url === 'string' ? homeAssistant.url.trim() : '';
  const token = typeof homeAssistant.token === 'string' ? homeAssistant.token.trim() : '';

  return {
    hasUrl: !!url && !HOME_ASSISTANT_URL_PLACEHOLDERS.has(url),
    hasToken: !!token && token !== HOME_ASSISTANT_TOKEN_PLACEHOLDER,
    secureStoragePending: secureStoragePending === true,
    ...(runtimeState ? { runtimeState } : {}),
    // OAuth users never typed a token, so the pin must not tell them to check one.
    ...(homeAssistant.authMethod === 'oauth'
      ? { authMethod: 'oauth', oauthStatus: String(homeAssistant.oauthStatus || '') }
      : {}),
  };
}

function normalizeDesktopPinActionRequest(entityId, action, payload = {}) {
  const normalizedEntityId = typeof entityId === 'string' ? entityId.trim() : '';
  const normalizedAction = typeof action === 'string' ? action.trim() : '';
  if (!normalizedEntityId || !DESKTOP_PIN_ALLOWED_ACTIONS.has(normalizedAction)) {
    return { success: false, error: 'Unauthorized desktop pin action' };
  }

  if (normalizedAction === 'focus-main' || normalizedAction === 'show-context-menu') {
    return {
      success: true,
      entityId: normalizedEntityId,
      action: normalizedAction,
      payload: {},
    };
  }

  if (normalizedAction === 'open-in-home-assistant') {
    const mode = isPlainObject(payload) && payload.mode === 'edit' ? 'edit' : 'view';
    return {
      success: true,
      entityId: normalizedEntityId,
      action: normalizedAction,
      payload: { mode },
    };
  }

  if (normalizedAction === 'camera-signal') {
    const invalid = { success: false, error: 'Invalid camera signal' };
    if (!normalizedEntityId.startsWith('camera.') || !isPlainObject(payload)) return invalid;
    const { type, key, offer, candidate } = payload;
    const signal = { type };
    if (type !== 'camera/stream' && type !== 'camera/webrtc/get_client_config') {
      if (typeof key !== 'string' || !key || key.length > 64) return invalid;
      signal.key = key;
      if (type === 'camera/webrtc/offer' && typeof offer === 'string' && offer.length <= 131072) {
        signal.offer = offer;
      } else if (type === 'camera/webrtc/candidate' && isPlainObject(candidate)) {
        signal.candidate = cloneJsonObject(candidate);
      } else if (type !== 'stop') return invalid;
    }
    return {
      success: true,
      entityId: normalizedEntityId,
      action: normalizedAction,
      payload: signal,
    };
  }

  if (normalizedAction === 'open-details') {
    if (!DESKTOP_PIN_OPEN_DETAILS_DOMAINS.has(normalizedEntityId.split('.')[0])) {
      return { success: false, error: 'Unauthorized desktop pin action' };
    }
    return {
      success: true,
      entityId: normalizedEntityId,
      action: normalizedAction,
      payload: {},
    };
  }

  if (!isPlainObject(payload)) {
    return { success: false, error: 'Invalid desktop pin service request' };
  }

  const expectedDomain = normalizedEntityId.split('.')[0];
  const requestedDomain = typeof payload.domain === 'string' ? payload.domain.trim() : '';
  const service = typeof payload.service === 'string' ? payload.service.trim() : '';
  if (!expectedDomain || requestedDomain !== expectedDomain || !/^[a-z0-9_]+$/.test(service)) {
    return { success: false, error: 'Invalid desktop pin service request' };
  }

  const serviceData = cloneJsonObject(payload.serviceData);
  delete serviceData.target;
  delete serviceData.device_id;
  delete serviceData.area_id;
  serviceData.entity_id = normalizedEntityId;

  return {
    success: true,
    entityId: normalizedEntityId,
    action: normalizedAction,
    payload: {
      domain: expectedDomain,
      service,
      serviceData,
    },
  };
}

module.exports = {
  DESKTOP_PIN_ALLOWED_ACTIONS,
  createDesktopPinConnectionState,
  createDesktopPinRendererConfig,
  normalizeDesktopPinActionRequest,
  normalizeHaUnitSystem,
};
