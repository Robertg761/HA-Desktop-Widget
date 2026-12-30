/** Fetch graph ranges, plot series and keep comparison tiles up to date. */
import state from '../state.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import { t } from '../i18n.js';
import {
  formatClockDateTime,
  formatReadingNumber,
  getClockFaceTimeOptions,
  joinUnit,
} from '../format.js';
import { appendHistoryPoint, compactHistorySeries } from '../sparklines.js';
import {
  normalizeComparisonGraphHours,
  normalizeComparisonGraphSpan,
  sliceSeriesToWindow,
  buildTimeSeriesPoints,
  computeTimeDomain,
  computeValueDomainsByUnit,
  findSampleAtOrBefore,
  splitSeriesAtWindow,
  getComparisonGraph,
  getGraphSeriesAttribute,
  getSeriesColorSlot,
  readGraphSeriesUnit,
  readGraphSeriesValue,
} from '../comparison-graphs.js';
import {
  fetchLongTermStatistics,
  getStatisticsPeriod,
  statisticsToSeries,
} from '../sensor-statistics.js';
import {
  SENSOR_HISTORY_WINDOW_MS,
  SENSOR_HISTORY_REFRESH_THROTTLE_MS,
  parseSensorHistoryTimestamp,
  normalizeSensorHistoryResponse,
  assertSuccessfulWebSocketResponse,
  fetchSensorHistoryBatch,
  createSvgElement,
  createSvgDot,
} from './sensors.js';
import { sensorHistoryCache, graphRangeCache, ensureEntityCacheScope } from './entities.js';

const COMPARISON_GRAPH_WIDTH = 260;

const COMPARISON_GRAPH_HEIGHT = 90;

// The plot is inset so 2px strokes and the end-dot rings aren't clipped by the viewBox edge.
const COMPARISON_GRAPH_INSET = 4;

// The hover tooltip keeps this far from the pointer, and its series names never shrink below this.
const COMPARISON_GRAPH_TOOLTIP_GAP = 14;

const COMPARISON_GRAPH_TOOLTIP_NAME_MIN_WIDTH = 48;

const COMPARISON_GRAPH_REDRAW_INTERVAL_MS = 250;

// ---------------------------------------------------------------------------
// Comparison graph tiles
// ---------------------------------------------------------------------------

/**
 * Looks up a comparison graph in the current config.
 *
 * @param {string} graphId - The graph's synthetic entity ID (`graph:…`).
 * @returns {?{id: string, name: string, span: number, entityIds: string[]}} Null if it no longer exists.
 */
function getComparisonGraphById(graphId) {
  return getComparisonGraph(state.CONFIG || {}, graphId);
}

/**
 * Resolves a graph's configured entities into drawable series. The colour slot comes from the
 * entity's index in the persisted list, so hiding or failing to resolve one series never
 * repaints the others.
 */
function getComparisonGraphSeries(graph) {
  const hours = normalizeComparisonGraphHours(graph?.hours);
  const entityIds = Array.isArray(graph?.entityIds) ? graph.entityIds : [];
  const fallbackTemperatureUnit = state.UNIT_SYSTEM?.temperature || '';

  return entityIds.map((entityId, index) => {
    const entity = state.STATES?.[entityId] || null;
    return {
      entityId,
      entity,
      colorSlot: getSeriesColorSlot(index),
      name: entity ? utils.getEntityDisplayName(entity) : entityId,
      unit: readGraphSeriesUnit(entity, { fallbackTemperatureUnit }),
      value: readGraphSeriesValue(entity),
      series: getGraphRangeSeries(entityId, hours),
    };
  });
}

/**
 * The series a graph draws for one entity over its range. A day or less comes from the shared
 * 24 hour history, cut to the range; a week or a month comes from the statistics cache.
 */
function getGraphRangeSeries(entityId, hours) {
  if (hours > 24) return graphRangeCache.get(`${hours}|${entityId}`)?.series || [];
  const series = sensorHistoryCache.get(entityId)?.series || [];
  return hours === 24 ? series : sliceSeriesToWindow(series, hours * 3600000);
}

/**
 * Fills graphRangeCache for a graph that looks back a week or more. Long-term statistics answer
 * first (hourly for a week, daily beyond); an entity with none (a weather entity, a sensor the
 * recorder does not keep statistics for, a new recorder) is read from the recorder history for the
 * same window instead.
 *
 * @param {string[]} entityIds
 * @param {number} hours - 168 or 720.
 * @returns {Promise<void>}
 */
async function fetchGraphRangeBatch(entityIds, hours) {
  const generation = ensureEntityCacheScope();
  if (typeof websocket.request !== 'function') return;
  if (typeof websocket.isConnected === 'function' && !websocket.isConnected()) return;
  const now = Date.now();
  const stale = [...new Set(entityIds)].filter((entityId) => {
    const entry = graphRangeCache.get(`${hours}|${entityId}`);
    return !entry?.lastFetchAt || now - entry.lastFetchAt >= SENSOR_HISTORY_REFRESH_THROTTLE_MS;
  });
  if (!stale.length) return;

  const start = now - hours * 3600000;
  const store = (entityId, series) => {
    graphRangeCache.set(`${hours}|${entityId}`, {
      series: compactHistorySeries(series),
      lastFetchAt: Date.now(),
    });
  };
  try {
    const rows = await fetchLongTermStatistics(websocket, {
      statisticIds: stale.filter((entityId) => !getGraphSeriesAttribute(entityId)),
      startTime: start,
      endTime: now,
      period: getStatisticsPeriod(hours),
    });
    if (generation !== ensureEntityCacheScope()) return;
    const missing = [];
    stale.forEach((entityId) => {
      const series = statisticsToSeries(rows[entityId]);
      if (series.length) store(entityId, series);
      else missing.push(entityId);
    });
    for (const entityId of missing) {
      const withAttributes = !!getGraphSeriesAttribute(entityId);
      const response = assertSuccessfulWebSocketResponse(
        await websocket.request({
          type: 'history/history_during_period',
          start_time: new Date(start).toISOString(),
          end_time: new Date(now).toISOString(),
          entity_ids: [entityId],
          minimal_response: !withAttributes,
          no_attributes: !withAttributes,
          include_start_time_state: true,
          significant_changes_only: false,
        }),
        'Home Assistant history request failed'
      );
      if (generation !== ensureEntityCacheScope()) return;
      store(entityId, normalizeSensorHistoryResponse(response, entityId));
    }
  } catch (error) {
    // Keep what is cached and leave the throttle alone, so the next render tries again.
    console.warn('Comparison graph range request failed:', error);
  }
}

/**
 * Builds the multi-series SVG plot: one polyline per series, all projected onto a shared time axis
 * and a shared value domain.
 *
 * @param {Array<Object>} entries - Resolved series from getComparisonGraphSeries().
 * @returns {?{svg: SVGElement, crosshair: SVGElement, timeDomain: Object, plotWidth: number}}
 *   Null when there is nothing plottable yet.
 */
function buildComparisonGraphPlot(entries, windowMs = SENSOR_HISTORY_WINDOW_MS) {
  const plotWidth = COMPARISON_GRAPH_WIDTH - COMPARISON_GRAPH_INSET * 2;
  const plotHeight = COMPARISON_GRAPH_HEIGHT - COMPARISON_GRAPH_INSET * 2;
  const timeDomain = computeTimeDomain({ now: Date.now(), windowMs });
  if (!timeDomain) return null;

  // Sensors report at different times, so a line's samples rarely reach either edge. Split each
  // series into what was measured and what is merely held, so both edges can be drawn (making the
  // series comparable at the start and at "now") while staying visibly distinct from real data.
  const plotted = entries.map((entry) => ({
    ...entry,
    spans: splitSeriesAtWindow(entry.series, timeDomain),
  }));

  // One value domain per unit. Series in the same unit share a domain, so their real offset shows;
  // a series in a different unit (a humidity beside temperatures) is scaled against its own kind
  // instead of being crushed into a sliver by a domain it has no business sharing. This is what the
  // editor's mixed-unit warning promises the user.
  const domainByEntityId = computeValueDomainsByUnit(
    plotted.map((entry) => ({
      entityId: entry.entityId,
      unit: entry.unit,
      points: [...entry.spans.lead, ...entry.spans.measured, ...entry.spans.trail],
    }))
  );
  if (!domainByEntityId.size) return null;

  const svg = createSvgElement('svg', {
    class: 'comparison-graph-svg',
    viewBox: `0 0 ${COMPARISON_GRAPH_WIDTH} ${COMPARISON_GRAPH_HEIGHT}`,
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
    focusable: 'false',
  });

  const plot = createSvgElement('g', {
    transform: `translate(${COMPARISON_GRAPH_INSET}, ${COMPARISON_GRAPH_INSET})`,
  });

  const crosshair = createSvgElement('line', {
    class: 'comparison-graph-crosshair',
    y1: 0,
    y2: plotHeight,
    x1: 0,
    x2: 0,
    visibility: 'hidden',
  });
  plot.appendChild(crosshair);

  let drew = false;
  plotted.forEach((entry) => {
    // Absent when the series has no plottable points — there is no scale to draw it against.
    const valueDomain = domainByEntityId.get(entry.entityId);
    if (!valueDomain) return;

    const stroke = `var(--chart-series-${entry.colorSlot})`;
    const project = (span) =>
      buildTimeSeriesPoints(span, {
        timeDomain,
        valueDomain,
        width: plotWidth,
        height: plotHeight,
      });

    const drawSpan = (span, { held }) => {
      const points = project(span);
      if (!points) return null;

      const coords = points.split(' ');
      const firstX = Number(coords[0].split(',')[0]);
      const lastX = Number(coords[coords.length - 1].split(',')[0]);
      // A span narrower than a pixel (a sensor that reported seconds ago) would only add a stray
      // dash at the edge. Keep it in the data — for the end dot — but don't draw it.
      const visible = coords.length >= 2 && Math.abs(lastX - firstX) >= 0.5;

      if (visible || !held) drew = true;
      if (!visible) return points;

      plot.appendChild(
        createSvgElement('polyline', {
          class: held
            ? 'comparison-graph-line comparison-graph-line-held'
            : 'comparison-graph-line',
          points,
          fill: 'none',
          stroke,
          'stroke-width': 2,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        })
      );
      return points;
    };

    // Held spans are dashed: the value is known (a state persists until it changes) but nothing was
    // recorded there, and drawing it like real data would overstate what we know.
    drawSpan(entry.spans.lead, { held: true });
    drawSpan(entry.spans.measured, { held: false });
    const trail = drawSpan(entry.spans.trail, { held: true });

    // End dot at "now", ringed in the surface colour so overlapping sensors stay legible.
    const endPoints = trail || project(entry.spans.measured);
    if (!endPoints) return;
    const [endX, endY] = endPoints.split(' ').at(-1).split(',').map(Number);
    plot.appendChild(createSvgDot(endX, endY, 'comparison-graph-end-ring'));
    plot.appendChild(createSvgDot(endX, endY, 'comparison-graph-end-dot', { stroke }));
  });

  if (!drew) return null;

  svg.appendChild(plot);
  return { svg, crosshair, timeDomain, plotWidth };
}

// One decimal everywhere a graph shows a reading, so the legend and the hover tooltip agree and a
// value just below zero is not "-0".
function formatGraphReading(value, unit) {
  return joinUnit(formatReadingNumber(value, { maximum: 1 }), unit);
}

/**
 * Formats a series' current value for the legend.
 *
 * @param {Object} entry - A resolved series.
 * @returns {string} e.g. `21.4 °C`, or a placeholder when the entity has no numeric value.
 */
function formatComparisonGraphValue(entry) {
  if (entry.value === null || entry.value === undefined) return t('No data');
  return formatGraphReading(entry.value, entry.unit);
}

/**
 * Builds the legend: a colour swatch, name and live value per series.
 *
 * The legend is required, not decorative — several series colours fall below 3:1 contrast on the
 * light surface, so the visible name is what carries identity. Text stays in text tokens; the
 * colour lives in the swatch beside it, never in the text.
 *
 * @param {Array<Object>} entries - Resolved series.
 * @returns {HTMLElement}
 */
function buildComparisonGraphLegend(entries) {
  const legend = document.createElement('div');
  legend.className = 'comparison-graph-legend';

  entries.forEach((entry) => {
    const row = document.createElement('div');
    row.className = 'comparison-graph-legend-item';

    const swatch = document.createElement('span');
    swatch.className = 'comparison-graph-swatch';
    swatch.style.background = `var(--chart-series-${entry.colorSlot})`;

    const name = document.createElement('span');
    name.className = 'comparison-graph-legend-name';
    name.textContent = entry.name;

    const value = document.createElement('span');
    value.className = 'comparison-graph-legend-value';
    value.textContent = formatComparisonGraphValue(entry);

    row.appendChild(swatch);
    row.appendChild(name);
    row.appendChild(value);
    legend.appendChild(row);
  });

  return legend;
}

/**
 * Wires the crosshair and tooltip. The crosshair finds the time; the tooltip then lists EVERY
 * series at that time, so the pointer never has to land on a 2px line to read a value.
 *
 * @param {HTMLElement} frame - The positioned container the tooltip is placed in.
 * @param {{svg: SVGElement, crosshair: SVGElement, timeDomain: Object, plotWidth: number}} plot
 * @param {Array<Object>} entries - Resolved series.
 * @param {{clientX: ?number}} pointer - Where the pointer is over the tile, kept across repaints;
 *   null while it is elsewhere.
 * @returns {function({clientX: number}): void} The move handler, to show the readout at a point.
 */
function attachComparisonGraphHover(frame, plot, entries, pointer) {
  const { svg, crosshair, timeDomain, plotWidth } = plot;
  const spansDays = timeDomain.end - timeDomain.start >= 24 * 60 * 60 * 1000;

  const tooltip = document.createElement('div');
  tooltip.className = 'comparison-graph-tooltip';
  tooltip.hidden = true;
  frame.appendChild(tooltip);

  const hide = () => {
    pointer.clientX = null;
    tooltip.hidden = true;
    crosshair.setAttribute('visibility', 'hidden');
  };

  // A series name gives up its tail only as far as it has to: when the tooltip is wider than the
  // room on the roomier side of the pointer, the names (never below a few letters) take the
  // difference, so 'Upstairs bedroom temperature' and 'Upstairs bedroom humidity' still differ
  // wherever there is space to say so.
  const fitNames = (room) => {
    const names = [...tooltip.querySelectorAll('.comparison-graph-tooltip-name')];
    names.forEach((name) => {
      name.style.maxWidth = '';
    });
    const excess = tooltip.offsetWidth - room;
    const widest = Math.max(0, ...names.map((name) => name.offsetWidth));
    if (excess <= 0 || !widest) return;
    const cap = Math.max(COMPARISON_GRAPH_TOOLTIP_NAME_MIN_WIDTH, widest - excess);
    names.forEach((name) => {
      name.style.maxWidth = `${cap}px`;
    });
  };

  // Beside the pointer, on whichever side has room, so the crosshair and the curves being read stay
  // visible. A tooltip taller than the plot (four series or more) ends where the plot does and rises
  // over the header instead of dropping over the legend.
  const placeTooltip = (pointerX) => {
    const frameWidth = frame.clientWidth;
    const frameHeight = frame.clientHeight;
    fitNames(Math.max(pointerX, frameWidth - pointerX) - COMPARISON_GRAPH_TOOLTIP_GAP);
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    const gap = COMPARISON_GRAPH_TOOLTIP_GAP;
    let left = pointerX + gap;
    if (left + width > frameWidth) {
      left = pointerX - gap - width;
      // Room on neither side: sit at the edge with more of it left.
      if (left < 0) left = pointerX > frameWidth / 2 ? 0 : frameWidth - width;
    }
    tooltip.style.left = `${Math.max(0, Math.min(left, frameWidth - width))}px`;
    tooltip.style.top = `${Math.min(0, frameHeight - height)}px`;
  };

  const move = (event) => {
    pointer.clientX = event.clientX;
    const bounds = svg.getBoundingClientRect();
    if (!bounds.width) return;

    const ratio = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    // The plot sits inside the viewBox's margin, so the pointer's place on the plot is its place in
    // the box less that margin. Without it the crosshair trailed the pointer by up to 14px at the
    // edges and the time was read from the wrong spot.
    const plotX = Math.min(
      plotWidth,
      Math.max(0, ratio * COMPARISON_GRAPH_WIDTH - COMPARISON_GRAPH_INSET)
    );
    const timestamp = timeDomain.start + (timeDomain.end - timeDomain.start) * (plotX / plotWidth);

    crosshair.setAttribute('visibility', 'visible');
    crosshair.setAttribute('x1', String(plotX));
    crosshair.setAttribute('x2', String(plotX));

    // One tooltip lists every series at this time, so the pointer never has to land on a line.
    tooltip.textContent = '';

    const heading = document.createElement('div');
    heading.className = 'comparison-graph-tooltip-time';
    // Hour and minute, with the weekday once the graph reaches back a day or more, so a reading
    // from yesterday does not look like one from today.
    heading.textContent = formatClockDateTime(new Date(timestamp), {
      ...(spansDays ? { weekday: 'short' } : {}),
      ...getClockFaceTimeOptions(),
    });
    tooltip.appendChild(heading);

    entries.forEach((entry) => {
      // Every series is read at the SAME hovered time — the value it held then, which is its latest
      // sample at or before it. Snapping each series to its own nearest sample would list readings
      // taken at different moments under one heading, and could even answer with a reading the
      // entity had not reported yet.
      const sample = findSampleAtOrBefore(entry.series, timestamp);
      if (!sample) return;

      const row = document.createElement('div');
      row.className = 'comparison-graph-tooltip-row';

      const key = document.createElement('span');
      key.className = 'comparison-graph-tooltip-key';
      key.style.background = `var(--chart-series-${entry.colorSlot})`;

      const value = document.createElement('span');
      value.className = 'comparison-graph-tooltip-value';
      // Rounded as the legend rounds, so the same number is not 21.4567 here and 21.5 there.
      value.textContent = formatGraphReading(sample.value, entry.unit);

      const name = document.createElement('span');
      name.className = 'comparison-graph-tooltip-name';
      name.textContent = entry.name;

      row.appendChild(key);
      row.appendChild(value);
      row.appendChild(name);
      tooltip.appendChild(row);
    });

    tooltip.hidden = false;
    placeTooltip(event.clientX - frame.getBoundingClientRect().left);
  };

  frame.addEventListener('pointermove', move);
  frame.addEventListener('pointerleave', hide);
  return move;
}

// Where the pointer is over each graph tile. A repaint builds a new chart under a pointer that has
// not moved, so it fires no event of its own; this is how the readout follows it across.
const comparisonGraphPointers = new WeakMap();

/**
 * Renders (or re-renders) a graph tile's chart and legend.
 *
 * @param {HTMLElement} tile - The `.comparison-graph-tile` element.
 * @param {{id: string, name: string, span: number, entityIds: string[]}} graph
 * @returns {void}
 */
function renderComparisonGraphBody(tile, graph) {
  const body = tile.querySelector('.comparison-graph-body');
  if (!body) return;

  const entries = getComparisonGraphSeries(graph);
  const plot = buildComparisonGraphPlot(
    entries,
    normalizeComparisonGraphHours(graph?.hours) * 3600000
  );

  if (!plot) {
    // Hold whatever is already drawn rather than blanking the chart on a refresh that returned
    // nothing — a skeleton flash on every poll is worse than a slightly stale curve.
    if (body.querySelector('.comparison-graph-frame')) return;
    body.textContent = '';
    const empty = document.createElement('div');
    empty.className = 'comparison-graph-empty';
    empty.textContent = entries.length ? t('Waiting for history...') : t('No sensors selected');
    body.appendChild(empty);
    return;
  }

  let pointer = comparisonGraphPointers.get(tile);
  if (!pointer) {
    pointer = { clientX: null };
    comparisonGraphPointers.set(tile, pointer);
  }
  // Only a chart the pointer is still over gets its readout back. The pointer can go without a
  // pointerleave reaching the chart (the window hidden to the tray, the tile hidden by a page
  // switch, a chart replaced under it), and the readout then stayed at a point it had left.
  if (!body.querySelector('.comparison-graph-frame')?.matches(':hover')) pointer.clientX = null;
  const hoveredX = pointer.clientX;

  body.textContent = '';

  const frame = document.createElement('div');
  frame.className = 'comparison-graph-frame';
  frame.appendChild(plot.svg);
  const showReadoutAt = attachComparisonGraphHover(frame, plot, entries, pointer);

  body.appendChild(frame);
  body.appendChild(buildComparisonGraphLegend(entries));
  // A live reading repaints the chart while someone is reading it. The crosshair and the tooltip
  // are put back under the pointer, with the new values, or they vanished every time one of the
  // graphed sensors reported, which for a busy power sensor is every few seconds.
  if (hoveredX !== null) showReadoutAt({ clientX: hoveredX });
}

/**
 * The tile's reconciliation key. Structural only: a live value change keeps the tile and has
 * refreshComparisonGraphTiles() repaint its chart and legend, which puts the hover readout back
 * under the pointer (see renderComparisonGraphBody).
 *
 * @param {{id: string, name: string, span: number, entityIds: string[]}} graph
 * @returns {string}
 */
function getComparisonGraphSignature(graph) {
  return `graph|${graph.id}|${graph.name}|${graph.span}|${normalizeComparisonGraphHours(graph.hours)}|${(graph.entityIds || []).join(',')}`;
}

function getComparisonGraphRangeLabel(hours) {
  const value = normalizeComparisonGraphHours(hours);
  if (value === 6) return t('6h');
  if (value === 168) return t('7d');
  if (value === 720) return t('30d');
  return t('24h');
}

/**
 * Creates a comparison graph tile for the Quick Access grid.
 *
 * @param {string} graphId - The graph's synthetic entity ID (`graph:…`).
 * @returns {HTMLElement} A `.control-item` carrying `data-entity-id`, as the grid contract requires.
 */
function createComparisonGraphTile(graphId) {
  const graph = getComparisonGraphById(graphId);

  const tile = document.createElement('div');
  tile.className = 'control-item comparison-graph-tile';
  tile.dataset.entityId = graphId;

  const span = normalizeComparisonGraphSpan(graph?.span);
  tile.dataset.span = String(span);
  tile.style.gridColumn = `span ${span}`;

  if (!graph) {
    tile.classList.add('unavailable-entity');
    tile.textContent = t('Graph unavailable');
    return tile;
  }

  tile.dataset.renderSignature = getComparisonGraphSignature(graph);
  // Without a name the tile reads as loose text and a chart; the title names the whole group.
  tile.setAttribute('role', 'group');
  tile.setAttribute('aria-label', graph.name);

  const header = document.createElement('div');
  header.className = 'comparison-graph-header';

  const title = document.createElement('span');
  title.className = 'comparison-graph-title';
  title.textContent = graph.name;

  const range = document.createElement('span');
  range.className = 'comparison-graph-range';
  range.textContent = getComparisonGraphRangeLabel(graph.hours);

  header.appendChild(title);
  header.appendChild(range);
  tile.appendChild(header);

  const body = document.createElement('div');
  body.className = 'comparison-graph-body';
  tile.appendChild(body);

  hydrateComparisonGraphTile(tile, graphId);

  return tile;
}

/**
 * Paints a graph tile from cache, then fetches its history and repaints.
 *
 * Also called when an existing tile is re-used on a re-render: the first fetch happens before the
 * WebSocket is open (so it is rejected), and without a retry here the chart would stay empty until
 * the next structural change.
 *
 * @param {HTMLElement} tile - The `.comparison-graph-tile` element.
 * @param {string} graphId - The graph's synthetic entity ID (`graph:…`).
 * @param {Object} [options]
 * @param {boolean} [options.renderNow=true] - Paint from cache before fetching. Pass false when the
 *   tile is already showing a chart, so a refresh doesn't rebuild the DOM needlessly.
 * @returns {Promise<void>}
 */
async function hydrateComparisonGraphTile(tile, graphId, { renderNow = true } = {}) {
  const graph = getComparisonGraphById(graphId);
  if (!graph) return;

  if (renderNow) renderComparisonGraphBody(tile, graph);

  try {
    const hours = normalizeComparisonGraphHours(graph.hours);
    if (hours > 24) await fetchGraphRangeBatch(graph.entityIds, hours);
    else await fetchSensorHistoryBatch(graph.entityIds);
  } catch (error) {
    console.error('Error loading comparison graph history:', error);
    return;
  }

  if (!tile.isConnected) return;
  const current = getComparisonGraphById(graphId);
  if (current) renderComparisonGraphBody(tile, current);
}

/**
 * Applies each graph's configured width, clamped to the columns the grid actually has. The grid is
 * `repeat(auto-fit, minmax(120px, 1fr))`, so a narrow window may have fewer columns than the graph
 * asks for — and a span wider than the grid would add an implicit column and overflow horizontally.
 */
function applyComparisonGraphSpans(container) {
  const grid = container || document.getElementById('quick-controls');
  if (!grid) return;

  const tiles = grid.querySelectorAll('.comparison-graph-tile');
  if (!tiles.length) return;

  const templateColumns = window.getComputedStyle(grid).gridTemplateColumns || '';
  const columnCount = templateColumns.split(' ').filter(Boolean).length;

  tiles.forEach((tile) => {
    const desired = normalizeComparisonGraphSpan(Number(tile.dataset.span));
    const span = columnCount > 0 ? Math.min(desired, columnCount) : desired;
    tile.style.gridColumn = `span ${span}`;
  });
}

// Resizing the window changes how many columns fit, so the clamp has to be re-applied.
let comparisonGraphResizeTimer = null;

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('resize', () => {
    if (comparisonGraphResizeTimer) clearTimeout(comparisonGraphResizeTimer);
    comparisonGraphResizeTimer = setTimeout(() => {
      comparisonGraphResizeTimer = null;
      applyComparisonGraphSpans();
    }, 150);
  });
}

let comparisonGraphRedrawTimer = null;

// Graphs waiting for the next repaint. Each call only knows the graphs its own entity is in, and
// its reading is already in the history cache, so a graph forgotten here would keep a stale curve
// and legend until one of its own sensors reported again.
const pendingComparisonGraphIds = new Set();

/**
 * Repaints graph tiles in place after a live state change. Changes inside one window coalesce into
 * a single repaint of every graph that changed, and the window is a throttle, not a debounce: a
 * graph whose sensors report faster than the window still repaints once per window instead of
 * waiting for them to go quiet.
 *
 * @param {Object} entity - The Home Assistant entity that just changed.
 * @returns {void}
 */
function refreshComparisonGraphTiles(entity) {
  const entityId = entity?.entity_id;
  if (!entityId) return;

  const graphs = (state.CONFIG?.comparisonGraphs || []).filter(
    (graph) => Array.isArray(graph.entityIds) && graph.entityIds.includes(entityId)
  );
  if (!graphs.length) return;

  // A graphed entity usually has no tile of its own, so the tile update path never appends its
  // live reading to the history cache. Do it here or the curve stops at the last fetch. Reads the
  // value through the series resolver, since a weather entity's state is not its temperature.
  const entry = sensorHistoryCache.get(entityId);
  const value = readGraphSeriesValue(entity);
  if (entry && value !== null) {
    // A weather entity's temperature moves without its state moving, and `last_changed` only
    // tracks the state — so an attribute-backed reading dates itself by `last_updated`, or it
    // would be plotted back at whenever the sky last changed.
    const timestamp = parseSensorHistoryTimestamp(entity, {
      preferLastUpdated: !!getGraphSeriesAttribute(entityId),
    });
    const previous = entry.series[entry.series.length - 1];
    if (!previous || previous.timestamp !== timestamp || previous.value !== value) {
      entry.series = appendHistoryPoint(
        entry.series,
        { value, timestamp },
        { cutoff: Date.now() - SENSOR_HISTORY_WINDOW_MS }
      );
    }
  }

  graphs.forEach((graph) => pendingComparisonGraphIds.add(graph.id));
  if (comparisonGraphRedrawTimer) return;
  comparisonGraphRedrawTimer = setTimeout(() => {
    comparisonGraphRedrawTimer = null;
    const graphIds = [...pendingComparisonGraphIds];
    pendingComparisonGraphIds.clear();
    // Matched on the dataset rather than through a selector: a graph id contains a colon, and
    // building a selector out of it drags in CSS.escape — which this timer callback runs outside
    // of any try/catch, so a host without it takes the whole repaint down with a ReferenceError.
    const tiles = [...document.querySelectorAll('.comparison-graph-tile')];
    graphIds.forEach((graphId) => {
      const tile = tiles.find((node) => node.dataset.entityId === graphId);
      const current = getComparisonGraphById(graphId);
      if (tile && current) renderComparisonGraphBody(tile, current);
    });
  }, COMPARISON_GRAPH_REDRAW_INTERVAL_MS);
}

export {
  getComparisonGraphById,
  getComparisonGraphSignature,
  createComparisonGraphTile,
  hydrateComparisonGraphTile,
  applyComparisonGraphSpans,
  refreshComparisonGraphTiles,
};
