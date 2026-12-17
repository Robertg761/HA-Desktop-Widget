/**
 * Live hourly and daily weather forecasts for Home Assistant `weather.*` entities.
 *
 * Uses Home Assistant's `weather/subscribe_forecast` WebSocket subscription when available so an
 * open forecast dialog receives live updates, and falls back gracefully to
 * `weather.get_forecasts` (service call with response) and finally to the legacy
 * `entity.attributes.forecast` attribute on older Home Assistant servers or integrations.
 */

import { formatClockTime, formatDayLabel, formatMeasurement, formatPercent } from './format.js';
import { getWeatherConditionLabel, normalizeWeatherCondition } from './weather-icons.js';

const HOURLY_FORECAST_LIMIT = 24;
const DAILY_FORECAST_LIMIT = 7;
const DEFAULT_SUBSCRIBE_TIMEOUT_MS = 6000;
const LEGACY_HOURLY_THRESHOLD_HOURS = 12;

/**
 * Parses a finite numeric reading from a Home Assistant attribute or forecast field.
 * Preserves `0` and rejects empty strings, booleans, `null`, `undefined`, and `NaN`.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function readFiniteNumber(value) {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Parses a forecast timestamp string, Date, or numeric epoch into milliseconds since epoch.
 * Bare ISO dates (`YYYY-MM-DD`) are interpreted in local time so daily labels never shift a day
 * across timezones.
 *
 * @param {unknown} raw
 * @returns {number|null}
 */
function parseForecastTimestamp(raw) {
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T00:00:00`).getTime()
    : Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Normalizes one raw Home Assistant forecast entry into a consistent shape.
 *
 * @param {unknown} entry
 * @returns {Object|null}
 */
function normalizeForecastEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;

  const datetime = typeof entry.datetime === 'string' ? entry.datetime.trim() : '';
  const timestamp = parseForecastTimestamp(entry.datetime);
  const condition = typeof entry.condition === 'string' ? entry.condition.trim() : '';
  const temperature = readFiniteNumber(entry.temperature);
  const templow = readFiniteNumber(entry.templow);
  const rawPrecipProb = readFiniteNumber(entry.precipitation_probability);
  const precipitationProbability =
    rawPrecipProb === null ? null : Math.max(0, Math.min(100, rawPrecipProb));
  const precipitation = readFiniteNumber(entry.precipitation);
  const windSpeed = readFiniteNumber(entry.wind_speed);
  const isDaytime = typeof entry.is_daytime === 'boolean' ? entry.is_daytime : null;

  if (!datetime && timestamp === null && !condition && temperature === null) {
    return null;
  }

  return {
    datetime,
    timestamp,
    condition,
    normalizedCondition: normalizeWeatherCondition(condition),
    conditionLabel: getWeatherConditionLabel(condition),
    temperature,
    templow,
    precipitationProbability,
    precipitation,
    windSpeed,
    isDaytime,
  };
}

/**
 * Normalizes and bounds a list of Home Assistant forecast entries.
 *
 * @param {unknown} entries
 * @param {Object} [options]
 * @param {'hourly'|'daily'} [options.type='daily']
 * @param {number} [options.limit]
 * @returns {Array<Object>}
 */
function normalizeForecastEntries(entries, { type = 'daily', limit } = {}) {
  if (!Array.isArray(entries)) return [];
  const defaultLimit = type === 'hourly' ? HOURLY_FORECAST_LIMIT : DAILY_FORECAST_LIMIT;
  const effectiveLimit = Number.isInteger(limit) && limit > 0 ? limit : defaultLimit;

  const normalized = [];
  for (const entry of entries) {
    const item = normalizeForecastEntry(entry);
    if (!item) continue;
    normalized.push(item);
    if (normalized.length >= effectiveLimit) break;
  }
  return normalized;
}

/**
 * Resolves display units for a weather entity using its own attributes first and Home Assistant's
 * unit system second, matching how the Weather primary card renders readings.
 *
 * @param {Object|null} entity
 * @param {Object|null} [unitSystem]
 * @returns {{
 *   temperature: string,
 *   precipitation: string,
 *   windSpeed: { unit: string, multiplier: number }
 * }}
 */
function resolveWeatherUnits(entity, unitSystem = {}) {
  const attrs = entity?.attributes || {};
  const temperature = attrs.temperature_unit || unitSystem?.temperature || '°C';
  const precipitation = attrs.precipitation_unit || unitSystem?.precipitation || 'mm';

  const entityWindUnit =
    typeof attrs.wind_speed_unit === 'string' && attrs.wind_speed_unit.trim()
      ? attrs.wind_speed_unit.trim()
      : '';

  let windSpeed;
  if (entityWindUnit) {
    windSpeed = { unit: entityWindUnit, multiplier: 1 };
  } else {
    const haWindUnit = unitSystem?.wind_speed || 'm/s';
    const normalizedWindUnit = String(haWindUnit).trim().toLowerCase();
    if (normalizedWindUnit === 'm/s' || normalizedWindUnit === 'mps') {
      windSpeed = { unit: 'km/h', multiplier: 3.6 };
    } else {
      windSpeed = { unit: haWindUnit, multiplier: 1 };
    }
  }

  return { temperature, precipitation, windSpeed };
}

/**
 * Formats a forecast temperature reading with its unit.
 *
 * @param {unknown} value
 * @param {string} [tempUnit='°C']
 * @returns {string}
 */
function formatForecastTemperature(value, tempUnit = '°C') {
  const num = readFiniteNumber(value);
  if (num === null) return '--';
  return formatMeasurement(Math.round(num), tempUnit);
}

/**
 * Formats a forecast or current weather wind speed using the entity/system wind unit.
 *
 * @param {unknown} rawSpeed
 * @param {Object|null} entity
 * @param {Object|null} [unitSystem]
 * @returns {string}
 */
function formatForecastWindSpeed(rawSpeed, entity, unitSystem = {}) {
  const num = readFiniteNumber(rawSpeed);
  if (num === null) return '--';
  const { windSpeed } = resolveWeatherUnits(entity, unitSystem);
  return formatMeasurement(Math.round(num * windSpeed.multiplier), windSpeed.unit);
}

/**
 * Formats a precipitation probability percentage (0–100), or an empty string when unavailable.
 *
 * @param {unknown} value
 * @returns {string}
 */
function formatForecastPrecipitationProbability(value) {
  const num = readFiniteNumber(value);
  if (num === null) return '';
  return formatPercent(Math.round(num), { maximumFractionDigits: 0 });
}

/**
 * Formats a precipitation amount with its unit, or an empty string when unavailable.
 *
 * @param {unknown} value
 * @param {string} [precipUnit='mm']
 * @returns {string}
 */
function formatForecastPrecipitation(value, precipUnit = 'mm') {
  const num = readFiniteNumber(value);
  if (num === null) return '';
  return formatMeasurement(num, precipUnit, { maximumFractionDigits: 1 });
}

/**
 * Formats an hourly forecast timestamp using the user's 12/24-hour clock format.
 *
 * @param {unknown} datetime
 * @returns {string}
 */
function formatHourlyTimeLabel(datetime) {
  const ts = parseForecastTimestamp(datetime);
  if (ts === null) return '--';
  return formatClockTime(new Date(ts));
}

/**
 * Formats a daily forecast date as a nearby day ("Today", "Tomorrow"), weekday ("Fri"), or date.
 *
 * @param {unknown} datetime
 * @param {Object} [options]
 * @param {number} [options.now]
 * @returns {string}
 */
function formatDailyDateLabel(datetime, { now = Date.now() } = {}) {
  const ts = parseForecastTimestamp(datetime);
  if (ts === null) return '--';
  return formatDayLabel(new Date(ts), now);
}

/**
 * Computes the overall minimum and maximum temperatures across daily forecast entries so the UI
 * can scale each day's low-to-high temperature range bar proportionally.
 *
 * @param {Array<Object>} entries
 * @returns {{ min: number, max: number }|null}
 */
function computeDailyTemperatureBounds(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  for (const entry of entries) {
    if (entry?.templow != null && Number.isFinite(entry.templow)) {
      min = Math.min(min, entry.templow);
      max = Math.max(max, entry.templow);
    }
    if (entry?.temperature != null && Number.isFinite(entry.temperature)) {
      min = Math.min(min, entry.temperature);
      max = Math.max(max, entry.temperature);
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { min, max };
}

/**
 * Extracts a forecast array from Home Assistant's `weather.get_forecasts` service response.
 *
 * @param {unknown} response
 * @param {string} entityId
 * @returns {Array<Object>|null}
 */
function extractForecastFromServiceResponse(response, entityId) {
  if (!response || typeof response !== 'object') return null;
  if (Array.isArray(response?.[entityId]?.forecast)) {
    return response[entityId].forecast;
  }
  if (Array.isArray(response?.response?.[entityId]?.forecast)) {
    return response.response[entityId].forecast;
  }
  if (Array.isArray(response?.result?.response?.[entityId]?.forecast)) {
    return response.result.response[entityId].forecast;
  }
  if (Array.isArray(response?.forecast)) {
    return response.forecast;
  }
  return null;
}

/**
 * Infers whether a legacy `entity.attributes.forecast` array represents hourly or daily entries
 * from the time step between its first two valid timestamps.
 *
 * @param {Array<Object>} entries
 * @returns {'hourly'|'daily'}
 */
function classifyLegacyForecastType(entries) {
  if (!Array.isArray(entries) || entries.length < 2) return 'daily';
  const timestamps = [];
  for (const entry of entries) {
    const ts = parseForecastTimestamp(entry?.datetime);
    if (ts !== null) timestamps.push(ts);
    if (timestamps.length >= 2) break;
  }
  if (timestamps.length < 2) return 'daily';
  const diffHours = Math.abs(timestamps[1] - timestamps[0]) / (60 * 60 * 1000);
  return diffHours > 0 && diffHours < LEGACY_HOURLY_THRESHOLD_HOURS ? 'hourly' : 'daily';
}

/**
 * Reads a legacy `entity.attributes.forecast` array when its granularity matches `forecastType`.
 *
 * @param {Object|null} entity
 * @param {'hourly'|'daily'} forecastType
 * @returns {Array<Object>|null}
 */
function getLegacyForecast(entity, forecastType) {
  const legacy = entity?.attributes?.forecast;
  if (!Array.isArray(legacy) || legacy.length === 0) return null;
  return classifyLegacyForecastType(legacy) === forecastType ? legacy : null;
}

function isUnsupportedForecastError(error) {
  if (!error) return false;
  const code = String(error.code || error?.details?.code || '')
    .trim()
    .toLowerCase();
  if (
    code === 'not_supported' ||
    code === 'forecast_not_supported' ||
    code === 'invalid_format' ||
    code === 'service_validation_error'
  ) {
    return true;
  }
  const message = String(error.message || '').toLowerCase();
  return (
    message.includes('does not support') ||
    message.includes('not supported') ||
    message.includes('unsupported forecast')
  );
}

/**
 * Subscribes to one forecast type (`hourly` or `daily`) for a Home Assistant weather entity.
 *
 * Fallback chain:
 * 1. `weather/subscribe_forecast` WebSocket subscription (live updates while open)
 * 2. `weather.get_forecasts` service call with response
 * 3. Legacy `entity.attributes.forecast` attribute
 *
 * @param {string} entityId
 * @param {'hourly'|'daily'} forecastType
 * @param {Object} options
 * @param {Object} options.websocket
 * @param {Object|null} [options.entity]
 * @param {number} [options.limit]
 * @param {number} [options.timeoutMs]
 * @param {(update: {
 *   type: 'hourly'|'daily',
 *   status: 'ready'|'empty'|'unsupported'|'offline'|'error',
 *   source: 'subscribe'|'service'|'attribute'|'none',
 *   entries: Array<Object>,
 *   error: Error|Object|null
 * }) => void} options.onUpdate
 * @returns {() => void} Disposes the subscription and suppresses any further updates.
 */
function subscribeWeatherForecast(
  entityId,
  forecastType,
  {
    websocket,
    entity = null,
    limit,
    timeoutMs = DEFAULT_SUBSCRIBE_TIMEOUT_MS,
    onUpdate = () => {},
  } = {}
) {
  let disposed = false;
  let receivedLiveEvent = false;
  let fallbackStarted = false;
  let unsubscribe = null;
  let fallbackTimer = null;

  const clearFallbackTimer = () => {
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  const stopSubscription = () => {
    clearFallbackTimer();
    const stop = unsubscribe;
    unsubscribe = null;
    if (typeof stop === 'function') {
      try {
        stop();
      } catch {
        // Ignore cleanup failures when closing the dialog or switching entities.
      }
    }
  };

  const emitUpdate = (payload) => {
    if (disposed) return;
    onUpdate({
      type: forecastType,
      error: null,
      ...payload,
    });
  };

  const emitEntries = (rawEntries, source) => {
    const entries = normalizeForecastEntries(rawEntries, { type: forecastType, limit });
    emitUpdate({
      status: entries.length > 0 ? 'ready' : 'empty',
      source,
      entries,
    });
  };

  const tryServiceFallback = async () => {
    if (!websocket?.isConnected?.()) return { attempted: false, entries: null, error: null };

    const invoke =
      typeof websocket.callServiceWithResponse === 'function'
        ? () =>
            websocket.callServiceWithResponse('weather', 'get_forecasts', {
              entity_id: entityId,
              type: forecastType,
            })
        : typeof websocket.callService === 'function'
          ? () =>
              websocket.callService(
                'weather',
                'get_forecasts',
                { entity_id: entityId, type: forecastType },
                { returnResponse: true }
              )
          : null;

    if (!invoke) return { attempted: false, entries: null, error: null };

    try {
      const response = await invoke();
      const rawForecast = extractForecastFromServiceResponse(response, entityId);
      if (Array.isArray(rawForecast)) {
        return { attempted: true, entries: rawForecast, error: null };
      }
      return { attempted: true, entries: null, error: null };
    } catch (error) {
      return { attempted: true, entries: null, error };
    }
  };

  const runFallbackChain = async (initialError = null) => {
    if (disposed || fallbackStarted) return;
    fallbackStarted = true;
    stopSubscription();

    const connected = !!websocket?.isConnected?.();
    const serviceResult = await tryServiceFallback();
    if (disposed) return;

    if (Array.isArray(serviceResult.entries)) {
      emitEntries(serviceResult.entries, 'service');
      return;
    }

    const legacyRaw = getLegacyForecast(entity, forecastType);
    if (Array.isArray(legacyRaw)) {
      emitEntries(legacyRaw, 'attribute');
      return;
    }

    const finalError = serviceResult.error || initialError || null;
    if (!connected) {
      emitUpdate({
        status: 'offline',
        source: 'none',
        entries: [],
        error: finalError,
      });
      return;
    }

    if (isUnsupportedForecastError(finalError)) {
      emitUpdate({
        status: 'unsupported',
        source: 'none',
        entries: [],
        error: finalError,
      });
      return;
    }

    emitUpdate({
      status: finalError ? 'error' : 'empty',
      source: 'none',
      entries: [],
      error: finalError,
    });
  };

  if (!entityId || typeof entityId !== 'string') {
    Promise.resolve().then(() => {
      emitUpdate({ status: 'empty', source: 'none', entries: [] });
    });
    return () => {
      disposed = true;
    };
  }

  const canSubscribe =
    !!websocket?.isConnected?.() && typeof websocket.subscribeMessage === 'function';

  if (!canSubscribe) {
    Promise.resolve().then(() => runFallbackChain(null));
    return () => {
      disposed = true;
      stopSubscription();
    };
  }

  try {
    unsubscribe = websocket.subscribeMessage(
      {
        type: 'weather/subscribe_forecast',
        forecast_type: forecastType,
        entity_id: entityId,
      },
      (event) => {
        if (disposed) return;
        const rawForecast = Array.isArray(event?.forecast)
          ? event.forecast
          : Array.isArray(event)
            ? event
            : null;
        if (rawForecast === null) return;
        receivedLiveEvent = true;
        clearFallbackTimer();
        emitEntries(rawForecast, 'subscribe');
      },
      {
        onResult: (result) => {
          if (disposed) return;
          if (result && result.success === false) {
            void runFallbackChain(result.error || null);
            return;
          }
          if (!receivedLiveEvent && Number.isFinite(timeoutMs) && timeoutMs > 0) {
            clearFallbackTimer();
            fallbackTimer = setTimeout(() => {
              if (!receivedLiveEvent && !disposed) {
                void runFallbackChain(new Error('Forecast subscription timed out'));
              }
            }, timeoutMs);
          }
        },
      }
    );
  } catch (error) {
    Promise.resolve().then(() => runFallbackChain(error));
  }

  return () => {
    disposed = true;
    stopSubscription();
  };
}

/**
 * Subscribes to both hourly and daily forecasts for a weather entity and returns a single
 * disposer that cleanly unsubscribes both.
 *
 * @param {string} entityId
 * @param {Object} options
 * @param {Object} options.websocket
 * @param {Object|null} [options.entity]
 * @param {Array<'hourly'|'daily'>} [options.types=['hourly', 'daily']]
 * @param {number} [options.timeoutMs]
 * @param {Function} options.onUpdate
 * @returns {() => void}
 */
function subscribeWeatherForecasts(
  entityId,
  {
    websocket,
    entity = null,
    types = ['hourly', 'daily'],
    timeoutMs = DEFAULT_SUBSCRIBE_TIMEOUT_MS,
    onUpdate = () => {},
  } = {}
) {
  let disposed = false;
  const disposers = types.map((forecastType) =>
    subscribeWeatherForecast(entityId, forecastType, {
      websocket,
      entity,
      timeoutMs,
      onUpdate: (update) => {
        if (disposed) return;
        onUpdate(update);
      },
    })
  );

  return () => {
    if (disposed) return;
    disposed = true;
    disposers.forEach((dispose) => dispose());
  };
}

export {
  DAILY_FORECAST_LIMIT,
  HOURLY_FORECAST_LIMIT,
  classifyLegacyForecastType,
  computeDailyTemperatureBounds,
  extractForecastFromServiceResponse,
  formatDailyDateLabel,
  formatForecastPrecipitation,
  formatForecastPrecipitationProbability,
  formatForecastTemperature,
  formatForecastWindSpeed,
  formatHourlyTimeLabel,
  getLegacyForecast,
  normalizeForecastEntries,
  normalizeForecastEntry,
  parseForecastTimestamp,
  resolveWeatherUnits,
  subscribeWeatherForecast,
  subscribeWeatherForecasts,
};
