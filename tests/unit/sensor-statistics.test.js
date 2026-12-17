const {
  computeTimeWeightedAverage,
  fetchLongTermStatistics,
  getStatisticsPeriod,
  isCumulativeEnergySensor,
  normalizeStatisticsResponse,
  statisticsToSeries,
  summarizeStatistics,
} = require('../../src/sensor-statistics.js');

const HOUR = 3600000;
const START = Date.UTC(2026, 0, 1);
const END = START + 10 * HOUR;

describe('computeTimeWeightedAverage', () => {
  test('weights each reading by how long it held', () => {
    const series = [
      { value: 10, timestamp: START },
      { value: 20, timestamp: START + 9 * HOUR },
    ];
    expect(computeTimeWeightedAverage(series, { start: START, end: END })).toBeCloseTo(11);
  });

  test('is not pulled towards a burst of readings', () => {
    const burst = Array.from({ length: 20 }, (_, index) => ({
      value: 100,
      timestamp: START + 9 * HOUR + index * 1000,
    }));
    const series = [{ value: 0, timestamp: START }, ...burst];
    const weighted = computeTimeWeightedAverage(series, { start: START, end: END });
    const plain = series.reduce((sum, point) => sum + point.value, 0) / series.length;
    expect(plain).toBeGreaterThan(90);
    expect(weighted).toBeCloseTo(10, 0);
  });

  test('counts the reading before the window from the window start', () => {
    const series = [
      { value: 4, timestamp: START - 5 * HOUR },
      { value: 8, timestamp: START + 5 * HOUR },
    ];
    expect(computeTimeWeightedAverage(series, { start: START, end: END })).toBe(6);
  });

  test('measures from the first reading when the sensor had not reported yet', () => {
    const series = [{ value: 6, timestamp: START + 5 * HOUR }];
    expect(computeTimeWeightedAverage(series, { start: START, end: END })).toBe(6);
  });

  test('ignores readings after the end, unsorted input and non-numeric values', () => {
    const series = [
      { value: 99, timestamp: END + HOUR },
      { value: 2, timestamp: START + 5 * HOUR },
      { value: NaN, timestamp: START + 6 * HOUR },
      { value: 4, timestamp: START },
    ];
    expect(computeTimeWeightedAverage(series, { start: START, end: END })).toBe(3);
  });

  test('answers with the latest reading when it is at the very end', () => {
    expect(
      computeTimeWeightedAverage([{ value: 7, timestamp: END }], { start: END, end: END })
    ).toBe(7);
  });

  test('is null with nothing usable or a backwards window', () => {
    expect(computeTimeWeightedAverage([], { start: START, end: END })).toBeNull();
    expect(computeTimeWeightedAverage(null, { start: START, end: END })).toBeNull();
    expect(
      computeTimeWeightedAverage([{ value: 1, timestamp: END + 1 }], { start: START, end: END })
    ).toBeNull();
    expect(
      computeTimeWeightedAverage([{ value: 1, timestamp: START }], { start: END, end: START })
    ).toBeNull();
    expect(computeTimeWeightedAverage([{ value: 1, timestamp: START }])).toBeNull();
  });
});

describe('isCumulativeEnergySensor', () => {
  test.each([
    [{ attributes: { state_class: 'total_increasing' } }, true],
    [{ attributes: { state_class: 'total' } }, true],
    [{ attributes: { unit_of_measurement: 'kWh' } }, true],
    [{ attributes: { unit_of_measurement: 'Wh' } }, true],
    [{ attributes: { unit_of_measurement: 'MWh' } }, true],
    [{ attributes: { state_class: 'measurement', unit_of_measurement: 'kW' } }, false],
    [{ attributes: { unit_of_measurement: '°C' } }, false],
    [{ attributes: {} }, false],
    [{}, false],
    [null, false],
  ])('%j -> %s', (entity, expected) => {
    expect(isCumulativeEnergySensor(entity)).toBe(expected);
  });
});

describe('fetchLongTermStatistics', () => {
  const row = (offset, extra) => ({
    start: START + offset * HOUR,
    end: START + (offset + 1) * HOUR,
    ...extra,
  });

  test('asks the recorder for statistics and normalizes the rows', async () => {
    const websocket = {
      request: jest.fn(async () => ({
        'sensor.energy': [
          row(1, { sum: '12.5', change: 2, state: 30, mean: null }),
          row(0, { sum: 10.5, change: 1.5, state: 28 }),
        ],
        'sensor.bad': 'nope',
      })),
    };
    const result = await fetchLongTermStatistics(websocket, {
      statisticIds: ['sensor.energy', 'sensor.energy', 'sensor.bad'],
      startTime: START,
      endTime: END,
      period: 'day',
    });
    expect(websocket.request).toHaveBeenCalledWith({
      type: 'recorder/statistics_during_period',
      start_time: new Date(START).toISOString(),
      end_time: new Date(END).toISOString(),
      statistic_ids: ['sensor.energy', 'sensor.bad'],
      period: 'day',
      types: ['mean', 'min', 'max', 'sum', 'change', 'state'],
    });
    expect(result['sensor.energy'].map((entry) => entry.timestamp)).toEqual([START, START + HOUR]);
    expect(result['sensor.energy'][1]).toMatchObject({
      sum: 12.5,
      change: 2,
      state: 30,
      mean: null,
    });
    expect(result['sensor.bad']).toBeUndefined();
  });

  test('reads a result wrapper, ISO times and times in seconds', () => {
    const result = normalizeStatisticsResponse({
      result: {
        'sensor.a': [
          { start: '2026-01-01T00:00:00Z', mean: 1 },
          { start: START / 1000 + 3600, mean: 2 },
          { start: 'garbage', mean: 3 },
        ],
      },
    });
    expect(result['sensor.a']).toHaveLength(2);
    expect(result['sensor.a'][0].timestamp).toBe(START);
    expect(result['sensor.a'][1].timestamp).toBe(START + HOUR);
  });

  test('omits the end time when none is given, and asks for nothing without ids', async () => {
    const websocket = { request: jest.fn(async () => ({})) };
    await fetchLongTermStatistics(websocket, { statisticIds: ['sensor.a'], startTime: START });
    expect(websocket.request.mock.calls[0][0]).not.toHaveProperty('end_time');
    expect(websocket.request.mock.calls[0][0].period).toBe('hour');
    expect(
      await fetchLongTermStatistics(websocket, { statisticIds: [], startTime: START })
    ).toEqual({});
    expect(websocket.request).toHaveBeenCalledTimes(1);
  });

  test('rejects when Home Assistant refuses the request', async () => {
    const websocket = {
      request: jest.fn(async () => ({ success: false, error: { message: 'no recorder' } })),
    };
    await expect(
      fetchLongTermStatistics(websocket, { statisticIds: ['sensor.a'], startTime: START })
    ).rejects.toThrow('no recorder');
  });
});

describe('statistics rows as figures', () => {
  test('a measurement plots its mean, a counter its state and then its sum', () => {
    expect(
      statisticsToSeries([
        { timestamp: 1, mean: 2, state: 9, sum: 9 },
        { timestamp: 2, mean: null, state: 5, sum: 8 },
        { timestamp: 3, mean: null, state: null, sum: 7 },
        { timestamp: 4, mean: null, state: null, sum: null },
      ])
    ).toEqual([
      { value: 2, timestamp: 1 },
      { value: 5, timestamp: 2 },
      { value: 7, timestamp: 3 },
    ]);
    expect(statisticsToSeries(undefined)).toEqual([]);
  });

  test('summarizes a measurement by its extremes and the mean of its means', () => {
    expect(
      summarizeStatistics([
        { mean: 10, min: 4, max: 12, change: null, sum: null },
        { mean: 20, min: 18, max: 30, change: null, sum: null },
      ])
    ).toEqual({ min: 4, max: 30, average: 15, total: null });
  });

  test('summarizes a counter with its total change, or the difference of its sums', () => {
    expect(
      summarizeStatistics([
        { state: 10, sum: 100, change: 1.5 },
        { state: 12, sum: 102, change: 2 },
      ])
    ).toMatchObject({ min: 10, max: 12, total: 3.5 });
    expect(
      summarizeStatistics([
        { state: 10, sum: 100 },
        { state: 12, sum: 105 },
      ]).total
    ).toBe(5);
  });

  test('has no summary without a figure, and picks hourly or daily periods', () => {
    expect(summarizeStatistics([])).toBeNull();
    expect(summarizeStatistics([{ mean: null }])).toBeNull();
    expect(getStatisticsPeriod(168)).toBe('hour');
    expect(getStatisticsPeriod(720)).toBe('day');
    expect(getStatisticsPeriod(2160)).toBe('day');
  });
});
