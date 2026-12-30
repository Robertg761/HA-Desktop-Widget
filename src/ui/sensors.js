/** Batch history requests and fit sensor readings, sparklines and gauges. */
import state from '../state.js';
import { summarizeHistory } from '../sensor-history-detail.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import { getClimateTemperature, getSensorReading, parseNumericState } from '../format.js';
import { appendHistoryPoint, buildSparklinePoints, compactHistorySeries } from '../sparklines.js';
import {
  buildGaugeArc,
  clampGaugeFraction,
  formatGaugeBoundLabel,
  resolveGaugeRange,
} from '../sensor-gauge.js';
import {
  getFittedSensorValueFontSize,
  watchSensorValueFitInputs,
} from '../quick-access-ui-helpers.js';
import {
  buildTimeSeriesPoints,
  toFiniteNumber,
  getGraphSeriesAttribute,
} from '../comparison-graphs.js';
import { sensorHistoryCache, getEntityForDisplay, ensureEntityCacheScope } from './entities.js';
import {
  getQuickAccessTileOptions,
  getQuickAccessTileChartType,
  getQuickAccessTileGaugeRange,
} from './tile-options.js';
import { camera } from './camera-playback.js';

const SENSOR_HISTORY_WINDOW_MS = 24 * 60 * 60 * 1000;

const SENSOR_HISTORY_REFRESH_THROTTLE_MS = 5 * 60 * 1000;

const SENSOR_SPARKLINE_SVG_NS = 'http://www.w3.org/2000/svg';

const SENSOR_TILE_SPARKLINE_WIDTH = 96;

const SENSOR_TILE_SPARKLINE_HEIGHT = 24;

// A near-square box so the arc, not the tile width, sets the dial size and the reading fits inside it.
const SENSOR_TILE_GAUGE_WIDTH = 80;

const SENSOR_TILE_GAUGE_HEIGHT = 32;

const SENSOR_TILE_GAUGE_STROKE_WIDTH = 6;

const SENSOR_DETAIL_SPARKLINE_WIDTH = 420;

const SENSOR_DETAIL_SPARKLINE_HEIGHT = 120;

// How often a sensor dialog's value is spoken to a screen reader, whatever its update rate.
const SENSOR_ANNOUNCE_INTERVAL_MS = 8000;

// Sensors that count down (a kitchen timer), not readings; see isTimerLikeSensor.
function isTimerLikeSensorEntity(entity) {
  return utils.isTimerLikeSensor(entity);
}

function isQuickAccessTileValueSizeApplicable(entity) {
  const displayEntity = getEntityForDisplay(entity);
  if (!displayEntity?.entity_id) return false;

  if (displayEntity.entity_id.startsWith('sensor.')) return true;
  if (displayEntity.entity_id.startsWith('timer.')) return true;

  if (displayEntity.entity_id.startsWith('light.')) {
    if (displayEntity.state !== 'on') return true;
    const brightnessValue = Number(displayEntity.attributes?.brightness);
    return Number.isFinite(brightnessValue) && brightnessValue >= 0;
  }

  if (displayEntity.entity_id.startsWith('climate.')) {
    return getClimateTemperature(displayEntity) !== null;
  }

  return false;
}

// Whether Tile Settings offers the chart and gauge options. A sensor is a number sensor while its
// reading is one, and also while it is unknown or unavailable if it says what it measures or has a
// chart or gauge saved: those settings cannot be seen or changed in the one moment it drops out.
function isQuickAccessSensorChartApplicable(entity) {
  const displayEntity = getEntityForDisplay(entity) || entity;
  if (getQuickAccessSensorDisplayParts(displayEntity)) return true;
  if (displayEntity?.state !== 'unavailable' && displayEntity?.state !== 'unknown') return false;
  const attributes = displayEntity.attributes || {};
  const saved = getQuickAccessTileOptions(displayEntity.entity_id);
  return (
    !!attributes.unit_of_measurement ||
    ['measurement', 'total', 'total_increasing'].includes(attributes.state_class) ||
    saved?.chartType !== undefined ||
    saved?.gaugeMin !== undefined ||
    saved?.gaugeMax !== undefined
  );
}

// A sensor whose state is a plain number, so it can have a chart and a gauge. Codes with leading
// zeros ("02134") and forms like "1e3" are text.
function isFiniteNumericSensorState(entity) {
  return parseNumericState(entity?.state) !== null;
}

// The value, unit and text of a numeric sensor, rounded as the user's locale and the sensor's
// precision say; see getSensorReading.
function getQuickAccessSensorDisplayParts(entity) {
  return getSensorReading(entity);
}

function getSensorHistoryCacheEntry(entityId) {
  ensureEntityCacheScope();
  if (!sensorHistoryCache.has(entityId)) {
    sensorHistoryCache.set(entityId, {
      series: [],
      lastFetchAt: 0,
      promise: null,
    });
  }
  return sensorHistoryCache.get(entityId);
}

/**
 * When a reading was taken.
 *
 * `last_changed` moves only when the STATE changes; `last_updated` moves whenever anything about
 * the entity does, attributes included. For a series read out of an attribute — a weather entity's
 * temperature, a climate entity's current_temperature — the temperature can climb all morning while
 * the state ("partlycloudy", "heat") never moves, so `last_changed` is stale and would file every
 * new reading under the hour the sky last changed. Attribute-backed series therefore date their
 * readings by `last_updated`.
 *
 * State-backed series keep preferring `last_changed`: it is when the plotted value itself changed,
 * so an unrelated attribute edit doesn't restamp a reading that never moved.
 *
 * @param {Object} entry - A Home Assistant state object, or a history row.
 * @param {{preferLastUpdated?: boolean}} [options] - True for attribute-backed series.
 * @returns {number} Epoch milliseconds.
 */
function parseSensorHistoryTimestamp(entry, { preferLastUpdated = false } = {}) {
  // Compressed history rows carry `lu` (last_updated) and no `last_changed` at all.
  if (typeof entry?.lu === 'number' && Number.isFinite(entry.lu)) {
    return entry.lu * 1000;
  }

  const rawTimestamp = preferLastUpdated
    ? entry?.last_updated || entry?.last_changed
    : entry?.last_changed || entry?.last_updated;
  if (typeof rawTimestamp === 'number' && Number.isFinite(rawTimestamp)) {
    return rawTimestamp > 100000000000 ? rawTimestamp : rawTimestamp * 1000;
  }

  if (typeof rawTimestamp === 'string') {
    const parsed = Date.parse(rawTimestamp);
    if (Number.isFinite(parsed)) return parsed;
  }

  return Date.now();
}

function normalizeSensorHistoryResponse(
  response,
  entityId,
  { allowBareArray = true, trackGaps = false } = {}
) {
  const result = response?.result ?? response;
  // Home Assistant keys the result by entity id. The bare-array shape is a fallback, and is only
  // safe for a single-entity request — in a batch it would hand every sensor the same series.
  const entries =
    allowBareArray && Array.isArray(result)
      ? result
      : Array.isArray(result?.[entityId])
        ? result[entityId]
        : [];

  // Attribute-backed series (a weather entity's temperature) read the number out of the
  // attributes rather than the state.
  const attribute = getGraphSeriesAttribute(entityId);
  let lastAttributes = null;

  const points = entries
    .map((entry) => {
      let rawValue;
      if (attribute) {
        // History omits unchanged attributes, so carry the last known set forward.
        const attributes = entry?.a ?? entry?.attributes;
        if (attributes) lastAttributes = attributes;
        rawValue = lastAttributes?.[attribute];
      } else {
        rawValue = entry?.s ?? entry?.state;
      }

      // Not Number(): a missing or unavailable reading must stay missing rather than becoming a 0
      // that reads as a real measurement and drags the shared scale with it.
      const value = toFiniteNumber(rawValue);
      if (value === null && !trackGaps) return null;
      return {
        value,
        timestamp: parseSensorHistoryTimestamp(entry, { preferLastUpdated: !!attribute }),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.timestamp - b.timestamp);

  if (!trackGaps) return points;
  // End the preceding reading at the first missing sample. Charts still receive
  // only numeric points, while the average can exclude the unobserved interval.
  return points.filter((point, index) => {
    if (point.value !== null) return true;
    const previous = points[index - 1];
    if (previous && previous.value !== null) previous.validUntil = point.timestamp;
    return false;
  });
}

function assertSuccessfulWebSocketResponse(response, fallbackMessage) {
  if (response?.success !== false) return response;
  const message =
    response?.error?.message ||
    response?.error ||
    response?.message ||
    fallbackMessage ||
    'Home Assistant request failed';
  throw new Error(String(message));
}

/**
 * Drops samples older than the 24h window, but KEEPS the newest sample at or before the cutoff.
 *
 * That boundary sample is the entity's state at the start of the window (Home Assistant sends it
 * as the first row). Discarding it meant each line began at its own first *change* instead of at
 * the window edge, so lines started at different x positions and couldn't be compared. A Home
 * Assistant state persists until it changes, so this sample is what the entity read at the start
 * of the window.
 *
 * @param {Array<{value: number, timestamp: number}>} series
 * @param {number} [now]
 * @returns {Array<{value: number, timestamp: number}>} Chronological samples.
 */
function pruneSensorHistorySeries(series, now = Date.now()) {
  const cutoff = now - SENSOR_HISTORY_WINDOW_MS;
  const valid = (Array.isArray(series) ? series : [])
    .filter((point) => point && Number.isFinite(point.value) && Number.isFinite(point.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp);

  const inWindow = valid.filter((point) => point.timestamp >= cutoff);
  const boundary = valid.filter((point) => point.timestamp < cutoff).pop();

  // What is kept is only ever drawn small, and a sensor that reports every second records 86,400
  // rows a day.
  return compactHistorySeries(boundary ? [boundary, ...inWindow] : inWindow);
}

/**
 * A history reply, with the readings that came in live while it was on its way.
 *
 * Home Assistant answers as of the moment it was asked, so a reading that arrived over the socket
 * in the meantime is newer than the reply's last row and is not in it. Replacing the series with
 * the reply alone dropped that reading: a sensor with nothing recorded (a reply with no rows) lost
 * the line its tile had just drawn from the live value, depending on which of the two reached the
 * renderer first. Everything older than the reply's last row is the reply's to say.
 *
 * @param {Array<{value: number, timestamp: number}>} fetched - The reply, chronological.
 * @param {Array<{value: number, timestamp: number}>} cached - The series held before it landed.
 * @returns {Array<{value: number, timestamp: number}>}
 */
function mergeLiveSensorReadings(fetched, cached) {
  const newest = fetched.length ? fetched[fetched.length - 1].timestamp : -Infinity;
  return [...fetched, ...cached.filter((point) => point.timestamp > newest)];
}

/**
 * Fetches 24h history for several entities in a SINGLE Home Assistant request, and writes each
 * series into the shared per-entity cache. Entities that were fetched recently, or that already
 * have a request in flight, are served from cache rather than re-requested.
 *
 * @param {string[]} entityIds
 * @returns {Promise<Map<string, Array<{value:number, timestamp:number}>>>}
 */
async function fetchSensorHistoryBatch(entityIds) {
  const generation = ensureEntityCacheScope();
  const ids = [
    ...new Set(
      (Array.isArray(entityIds) ? entityIds : []).filter(
        (entityId) => typeof entityId === 'string' && entityId
      )
    ),
  ];
  if (!ids.length) return new Map();

  const now = Date.now();
  const inFlight = [];
  const stale = [];

  ids.forEach((entityId) => {
    const entry = getSensorHistoryCacheEntry(entityId);
    if (entry.promise) {
      inFlight.push(entry.promise);
      return;
    }
    if (entry.lastFetchAt && now - entry.lastFetchAt < SENSOR_HISTORY_REFRESH_THROTTLE_MS) return;
    stale.push(entityId);
  });

  const collect = () => {
    const seriesByEntity = new Map();
    if (generation !== ensureEntityCacheScope()) return seriesByEntity;
    ids.forEach((entityId) => {
      seriesByEntity.set(entityId, getSensorHistoryCacheEntry(entityId).series);
    });
    return seriesByEntity;
  };

  if (stale.length && typeof websocket.request !== 'function') {
    stale.forEach((entityId) => {
      getSensorHistoryCacheEntry(entityId).lastFetchAt = now;
    });
    stale.length = 0;
  }

  // Tiles render before the socket is open. Firing a request now would only be rejected, so skip it
  // — and deliberately don't stamp the throttle, so the next render retries once connected.
  if (stale.length && typeof websocket.isConnected === 'function' && !websocket.isConnected()) {
    stale.length = 0;
  }

  if (!stale.length) {
    await Promise.all(inFlight);
    return collect();
  }

  const end = new Date(now);
  const start = new Date(now - SENSOR_HISTORY_WINDOW_MS);

  // Attribute-backed series (weather/climate temperatures) need the attributes in the response, so
  // they can't share a request with plain state series, which fetch far less data.
  const stateIds = stale.filter((entityId) => !getGraphSeriesAttribute(entityId));
  const attributeIds = stale.filter((entityId) => getGraphSeriesAttribute(entityId));

  /**
   * Issues one history request for a batch of entities and writes the results into the cache.
   * The returned promise is stored on each entry so concurrent callers share it instead of
   * re-requesting.
   *
   * @param {string[]} batchIds - Entity IDs to fetch in this request.
   * @param {boolean} withAttributes - Whether the response must include attributes.
   * @returns {Promise<void>} Resolves once the cache has been updated.
   */
  const runRequest = (batchIds, withAttributes) => {
    let request;

    const run = async () => {
      try {
        const response = assertSuccessfulWebSocketResponse(
          await websocket.request({
            type: 'history/history_during_period',
            start_time: start.toISOString(),
            end_time: end.toISOString(),
            entity_ids: batchIds,
            minimal_response: !withAttributes,
            no_attributes: !withAttributes,
            // The entity's state at the start of the window, so every line can be drawn from the
            // left edge rather than from its own first change.
            include_start_time_state: true,
            // Home Assistant defaults this to true, which drops rows its per-domain "significant
            // change" rules consider uninteresting. For a weather entity only a CONDITION change is
            // significant, so a temperature drifting 22°->31° under an unchanged sky records nothing
            // — the outside series came back with 4 points a day. Ask for every recorded row.
            significant_changes_only: false,
          }),
          'Home Assistant history request failed'
        );

        if (generation !== ensureEntityCacheScope()) return;
        const completedAt = Date.now();
        batchIds.forEach((entityId) => {
          const entry = getSensorHistoryCacheEntry(entityId);
          entry.series = pruneSensorHistorySeries(
            mergeLiveSensorReadings(
              normalizeSensorHistoryResponse(response, entityId, {
                allowBareArray: batchIds.length === 1,
              }),
              entry.series
            ),
            completedAt
          );
          // Only a SUCCESSFUL fetch starts the refresh throttle. Tiles render before the WebSocket
          // is open, so the first attempt is rejected with "not connected"; stamping that failure
          // would leave the chart empty for the full five minutes.
          entry.lastFetchAt = completedAt;
        });
      } catch (error) {
        // Keep whatever is cached and leave the throttle untouched so the next render retries.
        // The tile shows its "waiting for history" state, so the user still gets feedback.
        console.warn('Sensor history request failed:', error);
      } finally {
        if (generation === ensureEntityCacheScope())
          batchIds.forEach((entityId) => {
            const entry = getSensorHistoryCacheEntry(entityId);
            if (entry.promise === request) entry.promise = null;
          });
      }
    };

    request = run();
    batchIds.forEach((entityId) => {
      getSensorHistoryCacheEntry(entityId).promise = request;
    });

    return request;
  };

  const requests = [];
  if (stateIds.length) requests.push(runRequest(stateIds, false));
  if (attributeIds.length) requests.push(runRequest(attributeIds, true));

  await Promise.all([...requests, ...inFlight]);
  return collect();
}

/**
 * Fetches 24h history for a single entity.
 *
 * @param {string} entityId
 * @returns {Promise<Array<{value: number, timestamp: number}>>} Chronological samples.
 */
async function fetchSensorHistory(entityId) {
  if (!entityId) return [];
  const seriesByEntity = await fetchSensorHistoryBatch([entityId]);
  return seriesByEntity.get(entityId) || [];
}

function appendLiveSensorHistoryValue(entity) {
  if (!entity?.entity_id || !isFiniteNumericSensorState(entity)) return;
  const entry = sensorHistoryCache.get(entity.entity_id);
  if (!entry) return;

  const value = Number(entity.state);
  const timestamp = parseSensorHistoryTimestamp(entity);
  const previous = entry.series[entry.series.length - 1];
  if (previous && previous.timestamp === timestamp && previous.value === value) return;

  entry.series = appendHistoryPoint(
    entry.series,
    { value, timestamp },
    { cutoff: Date.now() - SENSOR_HISTORY_WINDOW_MS }
  );
}

function createSensorSparklineSvg(series, { width, height, className }) {
  const values = Array.isArray(series) ? series.map((point) => point.value) : [];
  // A sensor unchanged for the whole window has one row of history. A reading holds until the next
  // one, so it draws as a flat line across the band, as the detail view does, not as a dot that the
  // stretched viewBox turns into a 6x2px dash.
  const plotted = values.length === 1 ? [values[0], values[0]] : values;
  const points = buildSparklinePoints(plotted, width, height);
  if (!points) return null;

  const svg = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'svg');
  svg.setAttribute('class', className);
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');

  // The CSS sets the stroke width in screen pixels (non-scaling-stroke), since the box stretches
  // the viewBox unevenly; this width is only the fallback.
  const polyline = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'polyline');
  polyline.setAttribute('points', points);
  polyline.setAttribute('fill', 'none');
  polyline.setAttribute('stroke', 'currentColor');
  polyline.setAttribute('stroke-width', '2');
  polyline.setAttribute('stroke-linecap', 'round');
  polyline.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(polyline);

  return svg;
}

function createSensorGaugeSvg(entity, series, customRange) {
  const range = resolveGaugeRange(entity, {
    series,
    min: customRange?.min ?? null,
    max: customRange?.max ?? null,
  });
  const fraction = clampGaugeFraction(entity.state, range.min, range.max);
  const arc = buildGaugeArc({
    width: SENSOR_TILE_GAUGE_WIDTH,
    height: SENSOR_TILE_GAUGE_HEIGHT,
    fraction,
    strokeWidth: SENSOR_TILE_GAUGE_STROKE_WIDTH,
  });

  const svg = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'svg');
  svg.setAttribute('class', 'control-sensor-gauge-svg');
  svg.setAttribute('viewBox', `0 0 ${SENSOR_TILE_GAUGE_WIDTH} ${SENSOR_TILE_GAUGE_HEIGHT}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMax meet');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('data-gauge-source', range.source);
  svg.setAttribute('data-gauge-min', String(range.min));
  svg.setAttribute('data-gauge-max', String(range.max));
  svg.setAttribute('data-gauge-fraction', fraction.toFixed(3));
  // The arc runs left to right whatever the language, and text-anchor follows the writing
  // direction: in a right-to-left page the bound labels would grow into the arc.
  svg.style.direction = 'ltr';

  const track = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'path');
  track.setAttribute('class', 'control-sensor-gauge-track');
  track.setAttribute('d', arc.trackPath);
  svg.appendChild(track);

  if (arc.valuePath) {
    const value = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'path');
    value.setAttribute('class', 'control-sensor-gauge-value');
    value.setAttribute('d', arc.valuePath);
    svg.appendChild(value);
  }

  const marker = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'circle');
  marker.setAttribute('class', 'control-sensor-gauge-marker');
  marker.setAttribute('cx', String(arc.endX));
  marker.setAttribute('cy', String(arc.endY));
  marker.setAttribute('r', '3');
  svg.appendChild(marker);

  const minLabel = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'text');
  minLabel.setAttribute('class', 'control-sensor-gauge-bound');
  minLabel.setAttribute('x', String(arc.cx - arc.radius - 4));
  minLabel.setAttribute('y', String(arc.cy + 3));
  minLabel.setAttribute('text-anchor', 'end');
  minLabel.textContent = formatGaugeBoundLabel(range.min);
  svg.appendChild(minLabel);

  const maxLabel = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, 'text');
  maxLabel.setAttribute('class', 'control-sensor-gauge-bound');
  maxLabel.setAttribute('x', String(arc.cx + arc.radius + 4));
  maxLabel.setAttribute('y', String(arc.cy + 3));
  maxLabel.setAttribute('text-anchor', 'start');
  maxLabel.textContent = formatGaugeBoundLabel(range.max);
  svg.appendChild(maxLabel);

  return svg;
}

/**
 * Render (or clear) the chart band of a numeric sensor tile according to its chart type.
 * `series` may be empty: the gauge only needs the live value, the line chart then draws nothing.
 */
function renderSensorTileChart(tile, entity, series = []) {
  const entityId = entity?.entity_id;
  if (!tile || !entityId || tile.dataset.entityId !== entityId) return;
  const info = tile.querySelector('.control-info');
  if (!info) return;

  const chartType = getQuickAccessTileChartType(entityId);
  tile.dataset.chartType = chartType;
  info.querySelector('.control-sensor-sparkline')?.remove();
  info.querySelector('.control-sensor-gauge')?.remove();
  if (chartType === 'none') return;

  if (chartType === 'gauge') {
    const gauge = document.createElement('div');
    gauge.className = 'control-sensor-gauge';
    gauge.appendChild(createSensorGaugeSvg(entity, series, getQuickAccessTileGaugeRange(entityId)));
    info.appendChild(gauge);
    return;
  }

  const svg = createSensorSparklineSvg(series, {
    width: SENSOR_TILE_SPARKLINE_WIDTH,
    height: SENSOR_TILE_SPARKLINE_HEIGHT,
    className: 'control-sensor-sparkline-svg',
  });
  if (!svg) return;

  const sparkline = document.createElement('div');
  sparkline.className = 'control-sensor-sparkline';
  sparkline.appendChild(svg);
  info.appendChild(sparkline);
}

/**
 * Draws a number that is wider than its tile smaller, down to a floor, so it keeps all its digits
 * ('123,456.79' cut to '123,456…' reads as a smaller number than it is). The ellipsis stays as the
 * last resort.
 *
 * @param {HTMLElement} readout - The tile's `.control-sensor-readout`.
 */
function fitSensorTileValue(readout) {
  const value = readout?.querySelector('.control-sensor-value');
  if (!value?.isConnected) return;
  // Measured at the size the stylesheet gives it, with no transition in the way. Under reduced
  // motion every property eases over 0.01ms, so a refit read the previous fitted size as the
  // natural one, decided the number fitted, and left it cut at full size once the size settled.
  value.style.transition = 'none';
  value.style.removeProperty('font-size');
  const fitted = getFittedSensorValueFontSize({
    fontSize: parseFloat(getComputedStyle(value).fontSize),
    naturalWidth: value.scrollWidth,
    availableWidth: value.clientWidth,
  });
  if (fitted !== null) value.style.fontSize = `${fitted}px`;
  // Laid out at its new size before the transition comes back, so it does not ease into it.
  void value.offsetWidth;
  value.style.removeProperty('transition');
  readout.dataset.fitWidth = String(readout.clientWidth);
  readout.dataset.fitSize = readout.closest('.control-item')?.dataset.valueSize || '';
}

// Refits a reading when its tile's width changes (a resize, a different number of columns). The
// height changes with the font size, so only a change of width counts, or fitting would loop.
// Chromium's observer holds what it watches, and a readout holds its whole tile (the chart and
// about a hundred nodes), so a tile that leaves the page has to be let go: where the widget removes
// or replaces a tile (releaseSensorTileValueFit), and as the observer reports any other one leaving.
const sensorValueFitObserver =
  typeof ResizeObserver === 'function'
    ? new ResizeObserver((entries) => {
        // Fitting changes layout, which an observer must not do while it is being delivered.
        requestAnimationFrame(() => {
          for (const { target } of entries) {
            if (!target.isConnected) sensorValueFitObserver.unobserve(target);
            else if (target.dataset.fitWidth !== String(target.clientWidth)) {
              fitSensorTileValue(target);
            }
          }
        });
      })
    : null;

// Every reading on screen, fitted again: see watchSensorValueFitInputs for when.
function refitSensorTileValues() {
  document.querySelectorAll('.control-sensor-readout').forEach(fitSensorTileValue);
}

if (typeof document !== 'undefined' && document.body && document.defaultView) {
  watchSensorValueFitInputs(document, refitSensorTileValues);
}

/**
 * Refits a tile's reading whenever the tile's width changes; see sensorValueFitObserver.
 * @param {Element} tile
 */
function observeSensorTileValueFit(tile) {
  const readout = tile?.querySelector('.control-sensor-readout');
  if (readout) sensorValueFitObserver?.observe(readout);
}

/**
 * Lets go of everything the page keeps for a tile that is about to be removed or replaced: its
 * camera preview (stream, timers, observer) and the observer that refits its readings. Both hold
 * the whole tile, so a tile that skips this stays in memory after it leaves.
 * @param {Element} tile
 */
function releaseTile(tile) {
  camera.disposeCameraPreview?.(tile);
  releaseSensorTileValueFit(tile);
}

/**
 * Stops refitting the readings of a tile that is about to leave the page; see
 * sensorValueFitObserver.
 * @param {Element} tile
 */
function releaseSensorTileValueFit(tile) {
  if (!sensorValueFitObserver || !tile?.querySelectorAll) return;
  tile
    .querySelectorAll('.control-sensor-readout')
    .forEach((readout) => sensorValueFitObserver.unobserve(readout));
}

function mountSensorTileChart(tile, entity) {
  const generation = ensureEntityCacheScope();
  if (!tile || !entity?.entity_id || !isFiniteNumericSensorState(entity)) return;
  const chartType = getQuickAccessTileChartType(entity.entity_id);
  tile.dataset.chartType = chartType;
  if (chartType === 'none') return;

  const entry = sensorHistoryCache.get(entity.entity_id);
  if (entry?.series?.length || chartType === 'gauge') {
    renderSensorTileChart(tile, entity, entry?.series || []);
  }

  fetchSensorHistory(entity.entity_id).then(() => {
    if (generation !== ensureEntityCacheScope() || !tile.isConnected) return;
    const stateNow = state.STATES?.[entity.entity_id] || entity;
    const latest = isFiniteNumericSensorState(stateNow) ? stateNow : entity;
    // The reading the tile shows joins its line, as it does when the tile is redrawn later: a
    // sensor with nothing recorded draws the same line the first time as it does the second.
    appendLiveSensorHistoryValue(latest);
    renderSensorTileChart(tile, latest, sensorHistoryCache.get(entity.entity_id)?.series || []);
  });
}

function renderSensorDetailSparkline(container, series, timeDomain) {
  container.replaceChildren();
  const stats = summarizeHistory(series);
  container.hidden = !stats;
  if (!stats) return;
  const padding = Math.max((stats.max - stats.min) * 0.05, Math.abs(stats.max) * 0.01, 0.01);
  // A reading holds until the next one, so carry the last value on to "now". A period with a
  // single sample then draws a flat line instead of one dot at the far end.
  const last = series.findLast((point) => Number.isFinite(point.value));
  const drawn =
    Number.isFinite(timeDomain?.end) && last.timestamp < timeDomain.end
      ? [...series, { value: last.value, timestamp: timeDomain.end }]
      : series;
  const points = buildTimeSeriesPoints(drawn, {
    timeDomain,
    valueDomain: { min: stats.min - padding, max: stats.max + padding },
    width: SENSOR_DETAIL_SPARKLINE_WIDTH,
    height: SENSOR_DETAIL_SPARKLINE_HEIGHT,
  });
  const svg = createSvgElement('svg', {
    class: 'sensor-detail-sparkline-svg',
    viewBox: `0 0 ${SENSOR_DETAIL_SPARKLINE_WIDTH} ${SENSOR_DETAIL_SPARKLINE_HEIGHT}`,
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  svg.append(
    createSvgElement('polyline', {
      points,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
    })
  );
  if (series.length === 1) {
    const [cx, cy] = points.split(' ')[0].split(',');
    svg.append(createSvgDot(cx, cy, 'sensor-detail-sparkline-dot'));
  }
  container.append(svg);
}

/**
 * Creates an SVG element with the given attributes.
 *
 * @param {string} name - SVG tag name (e.g. `polyline`).
 * @param {Object<string, (string|number)>} [attributes]
 * @returns {SVGElement}
 */
function createSvgElement(name, attributes = {}) {
  const node = document.createElementNS(SENSOR_SPARKLINE_SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => {
    node.setAttribute(key, String(value));
  });
  return node;
}

/**
 * A round dot that stays round in an SVG stretched unevenly by preserveAspectRatio="none": a
 * zero-length segment with a round cap, whose width the CSS sets in screen pixels
 * (vector-effect: non-scaling-stroke). A <circle> would be drawn as an ellipse.
 *
 * @param {number|string} cx - Centre x, in viewBox units.
 * @param {number|string} cy - Centre y, in viewBox units.
 * @param {string} className - Class carrying the dot's colour and diameter.
 * @param {Object<string, (string|number)>} [attributes] - Extra attributes (the series stroke).
 * @returns {SVGElement}
 */
function createSvgDot(cx, cy, className, attributes = {}) {
  return createSvgElement('path', {
    class: className,
    d: `M${cx} ${cy}h0`,
    fill: 'none',
    'stroke-linecap': 'round',
    ...attributes,
  });
}

export {
  SENSOR_HISTORY_WINDOW_MS,
  SENSOR_HISTORY_REFRESH_THROTTLE_MS,
  SENSOR_ANNOUNCE_INTERVAL_MS,
  isTimerLikeSensorEntity,
  isQuickAccessTileValueSizeApplicable,
  isQuickAccessSensorChartApplicable,
  isFiniteNumericSensorState,
  getQuickAccessSensorDisplayParts,
  parseSensorHistoryTimestamp,
  normalizeSensorHistoryResponse,
  assertSuccessfulWebSocketResponse,
  fetchSensorHistoryBatch,
  appendLiveSensorHistoryValue,
  renderSensorTileChart,
  fitSensorTileValue,
  observeSensorTileValueFit,
  releaseTile,
  mountSensorTileChart,
  renderSensorDetailSparkline,
  createSvgElement,
  createSvgDot,
};
