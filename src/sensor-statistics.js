// Long-term statistics and time-weighted figures for numeric sensors.
//
// The recorder keeps full-resolution history for a few days (ten by default) and hourly and daily
// statistics for as long as the database is kept. Everything here is pure apart from
// fetchLongTermStatistics, which only talks to the websocket it is given.

const HOUR_MS = 3600000;
const ENERGY_UNITS = new Set(['kWh', 'Wh', 'MWh']);
const CUMULATIVE_STATE_CLASSES = new Set(['total', 'total_increasing']);
const STATISTICS_TYPES = ['mean', 'min', 'max', 'sum', 'change', 'state'];

// Windows longer than this are read from statistics rather than from the recorder history.
const STATISTICS_FROM_HOURS = 168;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function toNumber(value) {
  if (isFiniteNumber(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * The average of a stepwise series over a window, each reading weighted by how long it held.
 *
 * Home Assistant records a state when it changes, so a sensor that reports in bursts (a power
 * meter that sends ten readings in a minute, then nothing for an hour) would pull a plain mean
 * towards the busy minute. Here a reading counts for the time until the next one, or until `end`.
 * The newest reading at or before `start` is the state the window opened with and counts from
 * `start`. With none, the window is measured from the first reading: nothing is invented for the
 * time before the sensor reported.
 *
 * @param {Array<{value: number, timestamp: number}>} series
 * @param {{start: number, end: number}} window - Epoch milliseconds.
 * @returns {?number} Null when the series has nothing usable inside the window.
 */
function computeTimeWeightedAverage(series, { start, end } = {}) {
  const windowStart = Number(start);
  const windowEnd = Number(end);
  if (!Number.isFinite(windowStart) || !Number.isFinite(windowEnd) || windowEnd < windowStart) {
    return null;
  }

  const points = (Array.isArray(series) ? series : [])
    .filter(
      (point) => point && isFiniteNumber(point.value) && Number.isFinite(Number(point.timestamp))
    )
    .map((point) => ({
      value: point.value,
      timestamp: Number(point.timestamp),
      validUntil: point.validUntil,
    }))
    .filter((point) => point.timestamp <= windowEnd)
    .sort((a, b) => a.timestamp - b.timestamp);
  if (!points.length) return null;

  const firstInside = points.findIndex((point) => point.timestamp >= windowStart);
  const boundary = (firstInside === -1 ? points.length : firstInside) - 1;
  const used = points.slice(Math.max(boundary, 0));

  let weighted = 0;
  let duration = 0;
  used.forEach((point, index) => {
    const from = Math.max(point.timestamp, windowStart);
    const to = index + 1 < used.length ? used[index + 1].timestamp : windowEnd;
    const until = isFiniteNumber(point.validUntil) ? Math.min(to, point.validUntil) : to;
    const length = Math.max(0, until - from);
    weighted += point.value * length;
    duration += length;
  });

  // Every reading sits at the very end of the window (or the window has no length): there is no
  // duration to weight by, so the latest reading is the answer.
  if (duration === 0) return used[used.length - 1].value;
  return weighted / duration;
}

/**
 * Whether a sensor counts something up over time (energy meters, totals), so a long-term view can
 * show how much it changed over a period instead of only where it ended.
 *
 * @param {?{attributes?: Object}} entity
 * @returns {boolean}
 */
function isCumulativeEnergySensor(entity) {
  const attributes = entity?.attributes;
  if (!attributes || typeof attributes !== 'object') return false;
  if (CUMULATIVE_STATE_CLASSES.has(attributes.state_class)) return true;
  return ENERGY_UNITS.has(attributes.unit_of_measurement);
}

/** The period a statistics request uses: hourly up to a week, daily beyond. */
function getStatisticsPeriod(hours) {
  return Number(hours) > STATISTICS_FROM_HOURS ? 'day' : 'hour';
}

function toStatisticTimestamp(value) {
  if (isFiniteNumber(value)) return value > 100000000000 ? value : value * 1000;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Reads a `recorder/statistics_during_period` reply into rows per statistic id. Rows with no
 * readable start time are dropped; each figure is a number or null.
 *
 * @param {*} response
 * @returns {Object<string, Array<{timestamp: number, end: ?number, mean: ?number, min: ?number,
 *   max: ?number, sum: ?number, change: ?number, state: ?number}>>}
 */
function normalizeStatisticsResponse(response) {
  const result = response?.result ?? response;
  const byId = {};
  if (!result || typeof result !== 'object' || Array.isArray(result)) return byId;
  Object.entries(result).forEach(([statisticId, rows]) => {
    if (!Array.isArray(rows)) return;
    byId[statisticId] = rows
      .map((row) => {
        const timestamp = toStatisticTimestamp(row?.start);
        if (timestamp === null) return null;
        return {
          timestamp,
          end: toStatisticTimestamp(row?.end),
          mean: toNumber(row?.mean),
          min: toNumber(row?.min),
          max: toNumber(row?.max),
          sum: toNumber(row?.sum),
          change: toNumber(row?.change),
          state: toNumber(row?.state),
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.timestamp - b.timestamp);
  });
  return byId;
}

/**
 * Long-term statistics for some sensors, one row per period.
 *
 * @param {{request: Function}} websocket
 * @param {Object} options
 * @param {string[]} options.statisticIds
 * @param {number|Date|string} options.startTime
 * @param {number|Date|string} [options.endTime]
 * @param {'5minute'|'hour'|'day'|'week'|'month'} [options.period='hour']
 * @returns {Promise<Object>} See normalizeStatisticsResponse. An id the recorder has no
 *   statistics for is present with no rows or absent.
 */
async function fetchLongTermStatistics(
  websocket,
  { statisticIds, startTime, endTime, period = 'hour' } = {}
) {
  const ids = [...new Set((Array.isArray(statisticIds) ? statisticIds : []).filter(Boolean))];
  if (!ids.length) return {};
  const message = {
    type: 'recorder/statistics_during_period',
    start_time: new Date(startTime).toISOString(),
    statistic_ids: ids,
    period,
    types: STATISTICS_TYPES,
  };
  if (endTime !== undefined && endTime !== null) {
    message.end_time = new Date(endTime).toISOString();
  }
  const response = await websocket.request(message);
  if (response?.success === false) {
    throw new Error(response.error?.message || 'Statistics request failed');
  }
  return normalizeStatisticsResponse(response);
}

/**
 * Statistics rows as a chartable series. A measurement sensor plots its period mean; a counter
 * has no mean, so it plots where it stood at the start of each period, then its running sum.
 *
 * @param {Array<Object>} rows - From normalizeStatisticsResponse.
 * @returns {Array<{value: number, timestamp: number}>}
 */
function statisticsToSeries(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((row) => {
      const value = [row.mean, row.state, row.sum].find(isFiniteNumber);
      return value === undefined ? null : { value, timestamp: row.timestamp };
    })
    .filter(Boolean);
}

/**
 * Minimum, maximum, average and (for a counter) the total change over a run of statistics rows.
 * The average is the mean of the period means: periods are the same length, so each counts the
 * same. A counter without per-period `change` falls back to the difference of its sums, which
 * leaves out whatever the first period added.
 *
 * @param {Array<Object>} rows
 * @returns {?{min: number, max: number, average: number, total: ?number}}
 */
function summarizeStatistics(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const lows = list.map((row) => [row.min, row.mean, row.state].find(isFiniteNumber));
  const highs = list.map((row) => [row.max, row.mean, row.state].find(isFiniteNumber));
  const lowValues = lows.filter(isFiniteNumber);
  const highValues = highs.filter(isFiniteNumber);
  if (!lowValues.length || !highValues.length) return null;

  const means = list
    .map((row) => [row.mean, row.state].find(isFiniteNumber))
    .filter(isFiniteNumber);
  const average = means.length ? means.reduce((sum, value) => sum + value, 0) / means.length : null;

  const changes = list.map((row) => row.change).filter(isFiniteNumber);
  const sums = list.map((row) => row.sum).filter(isFiniteNumber);
  let total = null;
  if (changes.length) total = changes.reduce((sum, value) => sum + value, 0);
  else if (sums.length > 1) total = sums[sums.length - 1] - sums[0];

  return {
    min: Math.min(...lowValues),
    max: Math.max(...highValues),
    average: average ?? (Math.min(...lowValues) + Math.max(...highValues)) / 2,
    total,
  };
}

export {
  HOUR_MS,
  STATISTICS_FROM_HOURS,
  computeTimeWeightedAverage,
  fetchLongTermStatistics,
  getStatisticsPeriod,
  isCumulativeEnergySensor,
  normalizeStatisticsResponse,
  statisticsToSeries,
  summarizeStatistics,
};
