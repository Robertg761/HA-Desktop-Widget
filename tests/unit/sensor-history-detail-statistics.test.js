/**
 * @jest-environment jsdom
 */
const { mountSensorHistoryDetail } = require('../../src/sensor-history-detail.js');

const HOUR = 3600000;

function mount({ entity, request, normalize = () => [] }) {
  const modal = document.createElement('div');
  document.body.append(modal);
  const render = jest.fn();
  mountSensorHistoryDetail({
    body: modal,
    modal,
    entity,
    websocket: { request },
    normalize,
    render,
  });
  return { modal, render };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const figures = (modal) =>
  [...modal.querySelectorAll('.sensor-history-figure')].map((node) => node.textContent);

async function choosePeriod(modal, hours) {
  const select = modal.querySelector('select');
  select.value = String(hours);
  select.dispatchEvent(new Event('change'));
  await settle();
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('sensor history detail periods', () => {
  test('offers 30 and 90 days besides the existing periods', () => {
    const { modal } = mount({
      entity: { entity_id: 'sensor.a', attributes: {} },
      request: jest.fn(async () => ({})),
    });
    expect([...modal.querySelectorAll('option')].map((option) => option.value)).toEqual([
      '1',
      '6',
      '24',
      '168',
      '720',
      '2160',
    ]);
  });

  test('averages by how long each reading held, not by how many there were', async () => {
    const now = Date.now();
    const series = [
      { timestamp: now - 24 * HOUR + 1000, value: 0 },
      ...Array.from({ length: 10 }, (_, index) => ({
        timestamp: now - 1000 * (10 - index),
        value: 100,
      })),
    ];
    const { modal } = mount({
      entity: { entity_id: 'sensor.power', attributes: { unit_of_measurement: 'W' } },
      request: jest.fn(async () => ({})),
      normalize: () => series,
    });
    await settle();
    const average = figures(modal).find((text) => text.startsWith('Average'));
    // An unweighted mean of these eleven readings is about 91.
    expect(Number.parseFloat(average.replace(/[^\d.,-]/g, '').replace(',', '.'))).toBeLessThan(1);
  });

  test('reads 30 days from long-term statistics and totals a cumulative sensor', async () => {
    const now = Date.now();
    const request = jest.fn(async () => ({
      'sensor.energy': [
        { start: now - 2 * 24 * HOUR, end: now - 24 * HOUR, state: 100, sum: 100, change: 4 },
        { start: now - 24 * HOUR, end: now, state: 106, sum: 106, change: 6 },
      ],
    }));
    const { modal, render } = mount({
      entity: {
        entity_id: 'sensor.energy',
        attributes: { state_class: 'total_increasing', unit_of_measurement: 'kWh' },
      },
      request,
    });
    await settle();
    request.mockClear();
    await choosePeriod(modal, 720);

    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toMatchObject({
      type: 'recorder/statistics_during_period',
      statistic_ids: ['sensor.energy'],
      period: 'day',
    });
    expect(figures(modal)).toEqual([
      expect.stringMatching(/^Minimum 100/),
      expect.stringMatching(/^Maximum 106/),
      expect.stringMatching(/^Average 103/),
      expect.stringMatching(/^Total 10/),
    ]);
    expect(render).toHaveBeenLastCalledWith(
      expect.anything(),
      [expect.objectContaining({ value: 100 }), expect.objectContaining({ value: 106 })],
      expect.objectContaining({ start: expect.any(Number), end: expect.any(Number) })
    );
  });

  test('shows no total for a sensor that is not a counter', async () => {
    const now = Date.now();
    const request = jest.fn(async () => ({
      'sensor.temp': [{ start: now - 24 * HOUR, mean: 20, min: 18, max: 22 }],
    }));
    const { modal } = mount({
      entity: { entity_id: 'sensor.temp', attributes: { unit_of_measurement: '°C' } },
      request,
    });
    await settle();
    await choosePeriod(modal, 2160);
    expect(figures(modal).some((text) => text.startsWith('Total'))).toBe(false);
    expect(figures(modal)[2]).toMatch(/^Average 20/);
  });

  test('falls back to statistics for a week when the recorder history is empty', async () => {
    const now = Date.now();
    const request = jest.fn(async (message) =>
      message.type === 'recorder/statistics_during_period'
        ? { 'sensor.temp': [{ start: now - 3 * 24 * HOUR, mean: 15, min: 10, max: 20 }] }
        : { result: {} }
    );
    const { modal } = mount({
      entity: { entity_id: 'sensor.temp', attributes: {} },
      request,
    });
    await settle();
    request.mockClear();
    await choosePeriod(modal, 168);
    expect(request.mock.calls.map(([message]) => message.type)).toEqual([
      'history/history_during_period',
      'recorder/statistics_during_period',
    ]);
    expect(request.mock.calls[1][0].period).toBe('hour');
    expect(figures(modal)[0]).toBe('Minimum 10');
  });

  test('keeps an empty week empty when statistics fail too', async () => {
    const request = jest.fn(async (message) => {
      if (message.type === 'recorder/statistics_during_period') throw new Error('no stats');
      return { result: {} };
    });
    const { modal } = mount({ entity: { entity_id: 'sensor.temp', attributes: {} }, request });
    await settle();
    await choosePeriod(modal, 168);
    expect(modal.querySelector('.sensor-history-summary').textContent).toBe(
      'No recorded values in this period.'
    );
  });

  test('reports a failed 30 day request as a failure to load', async () => {
    const request = jest.fn(async (message) => {
      if (message.type === 'recorder/statistics_during_period') throw new Error('no stats');
      return { result: {} };
    });
    const { modal } = mount({ entity: { entity_id: 'sensor.temp', attributes: {} }, request });
    await settle();
    await choosePeriod(modal, 720);
    expect(modal.querySelector('.sensor-history-summary').textContent).toMatch(/Could not load/);
  });
});
