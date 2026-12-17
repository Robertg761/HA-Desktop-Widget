/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const { createMockElectronAPI } = require('../mocks/electron.js');

window.electronAPI = createMockElectronAPI();

jest.mock('../../src/camera.js', () => ({
  CAMERA_PREVIEW_REFRESH_OPTIONS: [],
  disposeCameraPreview: jest.fn(),
  mountCameraPreview: jest.fn(),
  normalizeCameraPreviewRefresh: jest.fn(() => 'off'),
  openCamera: jest.fn(),
  pruneCameraPreviews: jest.fn(),
  refreshCameraPreview: jest.fn(),
}));
jest.mock('../../src/icons.js', () => ({
  setIconContent: jest.fn(),
  applyCloseButtonIcons: jest.fn(),
}));
jest.mock('sortablejs', () => ({ create: jest.fn(() => ({ destroy: jest.fn() })) }));
jest.mock('../../src/ui-utils.js', () => ({
  showLoading: jest.fn(),
  setStatus: jest.fn(),
  applyTheme: jest.fn(),
  applyUiPreferences: jest.fn(),
  isFrostedGlassAvailable: jest.fn(() => false),
}));
jest.mock('../../src/dialogs.js', () => ({
  ...jest.requireActual('../../src/dialogs.js'),
  showToast: jest.fn(),
  showConfirm: jest.fn().mockResolvedValue(false),
}));
jest.mock('../../src/websocket.js', () => ({
  isConnected: jest.fn(() => true),
  subscribeMessage: jest.fn(),
  callServiceWithResponse: jest.fn(),
  callService: jest.fn().mockResolvedValue({}),
  request: jest.fn().mockResolvedValue({ result: {} }),
  on: jest.fn(),
  emit: jest.fn(),
}));

const forecast = require('../../src/weather-forecast.js');
const state = require('../../src/state.js').default;
const websocket = require('../../src/websocket.js');
const ui = require('../../src/ui.js');

const flushAsync = async () => {
  for (let i = 0; i < 6; i += 1) {
    await Promise.resolve();
  }
};

const indexHtml = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const parsedIndex = new DOMParser().parseFromString(indexHtml, 'text/html');
const forecastModalHtml = parsedIndex.getElementById('weather-forecast-modal').outerHTML;
const configModalHtml = parsedIndex.getElementById('weather-config-modal').outerHTML;

describe('weather-forecast pure helpers', () => {
  beforeEach(() => {
    state.setConfig({
      homeAssistant: { url: 'http://ha.local', token: 'token' },
      ui: { timeFormat: '24-hour' },
    });
    state.setUnitSystem({ temperature: '°C', wind_speed: 'm/s', precipitation: 'mm' });
  });

  it('normalizes forecast entries and preserves zero readings', () => {
    const entry = forecast.normalizeForecastEntry({
      datetime: '2026-06-10T14:00:00Z',
      condition: 'partlycloudy',
      temperature: 0,
      templow: -3.4,
      precipitation_probability: 0,
      precipitation: 0,
      wind_speed: 5.5,
      is_daytime: true,
    });

    expect(entry).toMatchObject({
      datetime: '2026-06-10T14:00:00Z',
      condition: 'partlycloudy',
      normalizedCondition: 'partlycloudy',
      conditionLabel: 'Partly cloudy',
      temperature: 0,
      templow: -3.4,
      precipitationProbability: 0,
      precipitation: 0,
      windSpeed: 5.5,
      isDaytime: true,
    });
    expect(Number.isFinite(entry.timestamp)).toBe(true);
  });

  it('clamps precipitation_probability to 0..100 and drops empty/invalid entries', () => {
    expect(forecast.normalizeForecastEntry(null)).toBeNull();
    expect(forecast.normalizeForecastEntry({})).toBeNull();

    const high = forecast.normalizeForecastEntry({
      datetime: '2026-06-10T14:00:00Z',
      condition: 'rainy',
      temperature: 14,
      precipitation_probability: 140,
    });
    const low = forecast.normalizeForecastEntry({
      datetime: '2026-06-10T15:00:00Z',
      condition: 'sunny',
      temperature: 16,
      precipitation_probability: -10,
    });

    expect(high.precipitationProbability).toBe(100);
    expect(low.precipitationProbability).toBe(0);
  });

  it('limits hourly entries to 24 and daily entries to 7 by default', () => {
    const makeItems = (count) =>
      Array.from({ length: count }, (_, idx) => ({
        datetime: `2026-06-${String(idx + 1).padStart(2, '0')}T12:00:00Z`,
        condition: 'sunny',
        temperature: 20 + idx,
      }));

    expect(forecast.normalizeForecastEntries(makeItems(30), { type: 'hourly' })).toHaveLength(
      forecast.HOURLY_FORECAST_LIMIT
    );
    expect(forecast.normalizeForecastEntries(makeItems(12), { type: 'daily' })).toHaveLength(
      forecast.DAILY_FORECAST_LIMIT
    );
    expect(
      forecast.normalizeForecastEntries(makeItems(12), { type: 'hourly', limit: 6 })
    ).toHaveLength(6);
  });

  it('resolves entity units before Home Assistant unit system and converts m/s to km/h', () => {
    expect(
      forecast.resolveWeatherUnits(
        {
          attributes: { temperature_unit: '°F', wind_speed_unit: 'mph', precipitation_unit: 'in' },
        },
        { temperature: '°C', wind_speed: 'm/s', precipitation: 'mm' }
      )
    ).toEqual({
      temperature: '°F',
      precipitation: 'in',
      windSpeed: { unit: 'mph', multiplier: 1 },
    });

    expect(
      forecast.resolveWeatherUnits(
        { attributes: {} },
        { temperature: '°C', wind_speed: 'm/s', precipitation: 'mm' }
      )
    ).toEqual({
      temperature: '°C',
      precipitation: 'mm',
      windSpeed: { unit: 'km/h', multiplier: 3.6 },
    });

    expect(forecast.formatForecastWindSpeed(10, { attributes: {} }, { wind_speed: 'm/s' })).toBe(
      '36\u00a0km/h'
    );
    expect(
      forecast.formatForecastWindSpeed(12.4, { attributes: { wind_speed_unit: 'mph' } }, {})
    ).toBe('12\u00a0mph');
    expect(forecast.formatForecastWindSpeed(null, { attributes: {} }, {})).toBe('--');
  });

  it('formats temperatures, precipitation, hourly times, and daily dates consistently', () => {
    expect(forecast.formatForecastTemperature(21.6, '°C')).toBe('22°C');
    expect(forecast.formatForecastTemperature(null, '°C')).toBe('--');
    expect(forecast.formatForecastPrecipitationProbability(64.8)).toBe('65%');
    expect(forecast.formatForecastPrecipitationProbability(null)).toBe('');
    expect(forecast.formatForecastPrecipitation(2.34, 'mm')).toBe('2.3\u00a0mm');
    expect(forecast.formatForecastPrecipitation(undefined, 'mm')).toBe('');

    const localSample = new Date(2026, 5, 10, 14, 0, 0);
    expect(forecast.formatHourlyTimeLabel(localSample.toISOString())).toBe('14:00');
    expect(forecast.formatHourlyTimeLabel('not-a-date')).toBe('--');

    const now = new Date(2026, 5, 10, 9, 0, 0).getTime();
    expect(forecast.formatDailyDateLabel('2026-06-10', { now })).toBe('Today');
    expect(forecast.formatDailyDateLabel('2026-06-11', { now })).toBe('Tomorrow');
    expect(forecast.formatDailyDateLabel('', { now })).toBe('--');
  });

  it('computes daily temperature bounds across high and low temperatures', () => {
    const bounds = forecast.computeDailyTemperatureBounds([
      { templow: 10, temperature: 20 },
      { templow: 8, temperature: 26 },
      { templow: 12, temperature: 22 },
    ]);
    expect(bounds).toEqual({ min: 8, max: 26 });
    expect(forecast.computeDailyTemperatureBounds([])).toBeNull();
  });

  it('classifies legacy entity.attributes.forecast granularity by timestamp spacing', () => {
    const hourlyLegacy = [
      { datetime: '2026-06-10T10:00:00Z', temperature: 18 },
      { datetime: '2026-06-10T11:00:00Z', temperature: 19 },
    ];
    const dailyLegacy = [
      { datetime: '2026-06-10T12:00:00Z', temperature: 22, templow: 12 },
      { datetime: '2026-06-11T12:00:00Z', temperature: 24, templow: 13 },
    ];

    expect(forecast.classifyLegacyForecastType(hourlyLegacy)).toBe('hourly');
    expect(forecast.classifyLegacyForecastType(dailyLegacy)).toBe('daily');
    expect(
      forecast.getLegacyForecast({ attributes: { forecast: hourlyLegacy } }, 'hourly')
    ).toEqual(hourlyLegacy);
    expect(
      forecast.getLegacyForecast({ attributes: { forecast: hourlyLegacy } }, 'daily')
    ).toBeNull();
    expect(forecast.getLegacyForecast({ attributes: { forecast: dailyLegacy } }, 'daily')).toEqual(
      dailyLegacy
    );
  });

  it('extracts forecasts from different weather.get_forecasts response shapes', () => {
    const items = [{ datetime: '2026-06-10', temperature: 21 }];
    expect(
      forecast.extractForecastFromServiceResponse(
        { 'weather.home': { forecast: items } },
        'weather.home'
      )
    ).toEqual(items);
    expect(
      forecast.extractForecastFromServiceResponse(
        { response: { 'weather.home': { forecast: items } } },
        'weather.home'
      )
    ).toEqual(items);
    expect(
      forecast.extractForecastFromServiceResponse({ forecast: items }, 'weather.home')
    ).toEqual(items);
    expect(forecast.extractForecastFromServiceResponse({}, 'weather.home')).toBeNull();
  });
});

describe('weather-forecast subscription and fallback chain', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses weather/subscribe_forecast, streams live updates, and unsubscribes on dispose', () => {
    const unsub = jest.fn();
    let capturedOnEvent;
    let capturedOnResult;
    const mockWs = {
      isConnected: () => true,
      subscribeMessage: jest.fn((payload, onEvent, options) => {
        capturedOnEvent = onEvent;
        capturedOnResult = options.onResult;
        return unsub;
      }),
      callServiceWithResponse: jest.fn(),
    };

    const updates = [];
    const dispose = forecast.subscribeWeatherForecast('weather.home', 'hourly', {
      websocket: mockWs,
      onUpdate: (u) => updates.push(u),
    });

    expect(mockWs.subscribeMessage).toHaveBeenCalledWith(
      {
        type: 'weather/subscribe_forecast',
        forecast_type: 'hourly',
        entity_id: 'weather.home',
      },
      expect.any(Function),
      expect.objectContaining({ onResult: expect.any(Function) })
    );

    capturedOnResult({ success: true });
    capturedOnEvent({
      type: 'hourly',
      forecast: [{ datetime: '2026-06-10T14:00:00Z', condition: 'sunny', temperature: 23 }],
    });

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      type: 'hourly',
      status: 'ready',
      source: 'subscribe',
    });
    expect(updates[0].entries[0].temperature).toBe(23);

    // Second live event updates the consumer.
    capturedOnEvent({
      type: 'hourly',
      forecast: [{ datetime: '2026-06-10T15:00:00Z', condition: 'cloudy', temperature: 21 }],
    });
    expect(updates).toHaveLength(2);
    expect(updates[1].entries[0].temperature).toBe(21);

    dispose();
    expect(unsub).toHaveBeenCalledTimes(1);

    // Late events after dispose are ignored.
    capturedOnEvent({
      type: 'hourly',
      forecast: [{ datetime: '2026-06-10T16:00:00Z', condition: 'rainy', temperature: 19 }],
    });
    expect(updates).toHaveLength(2);
    expect(mockWs.callServiceWithResponse).not.toHaveBeenCalled();
  });

  it('falls back to weather.get_forecasts when subscribe_forecast fails', async () => {
    const unsub = jest.fn();
    let capturedOnResult;
    const mockWs = {
      isConnected: () => true,
      subscribeMessage: jest.fn((_payload, _onEvent, options) => {
        capturedOnResult = options.onResult;
        return unsub;
      }),
      callServiceWithResponse: jest.fn().mockResolvedValue({
        'weather.home': {
          forecast: [{ datetime: '2026-06-10', condition: 'rainy', temperature: 18, templow: 11 }],
        },
      }),
    };

    const updates = [];
    forecast.subscribeWeatherForecast('weather.home', 'daily', {
      websocket: mockWs,
      onUpdate: (u) => updates.push(u),
    });

    capturedOnResult({
      success: false,
      error: { code: 'unknown_command', message: 'Unknown command' },
    });
    await flushAsync();

    expect(unsub).toHaveBeenCalledTimes(1);
    expect(mockWs.callServiceWithResponse).toHaveBeenCalledWith('weather', 'get_forecasts', {
      entity_id: 'weather.home',
      type: 'daily',
    });
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      type: 'daily',
      status: 'ready',
      source: 'service',
    });
    expect(updates[0].entries[0]).toMatchObject({ temperature: 18, templow: 11 });
  });

  it('falls back to weather.get_forecasts when subscribe_forecast times out without an event', async () => {
    jest.useFakeTimers();
    try {
      const unsub = jest.fn();
      let capturedOnResult;
      const mockWs = {
        isConnected: () => true,
        subscribeMessage: jest.fn((_payload, _onEvent, options) => {
          capturedOnResult = options.onResult;
          return unsub;
        }),
        callServiceWithResponse: jest.fn().mockResolvedValue({
          'weather.home': {
            forecast: [{ datetime: '2026-06-10T14:00:00Z', condition: 'sunny', temperature: 25 }],
          },
        }),
      };

      const updates = [];
      forecast.subscribeWeatherForecast('weather.home', 'hourly', {
        websocket: mockWs,
        timeoutMs: 1000,
        onUpdate: (u) => updates.push(u),
      });

      capturedOnResult({ success: true });
      jest.advanceTimersByTime(1000);
      await flushAsync();

      expect(unsub).toHaveBeenCalledTimes(1);
      expect(updates).toHaveLength(1);
      expect(updates[0]).toMatchObject({ status: 'ready', source: 'service' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('falls back to legacy entity.attributes.forecast when both subscribe and get_forecasts fail', async () => {
    let capturedOnResult;
    const mockWs = {
      isConnected: () => true,
      subscribeMessage: jest.fn((_payload, _onEvent, options) => {
        capturedOnResult = options.onResult;
        return jest.fn();
      }),
      callServiceWithResponse: jest.fn().mockRejectedValue(new Error('Service not found')),
    };

    const entity = {
      entity_id: 'weather.legacy',
      state: 'cloudy',
      attributes: {
        forecast: [
          { datetime: '2026-06-10', condition: 'cloudy', temperature: 19, templow: 12 },
          { datetime: '2026-06-11', condition: 'sunny', temperature: 23, templow: 14 },
        ],
      },
    };

    const updates = [];
    forecast.subscribeWeatherForecast('weather.legacy', 'daily', {
      websocket: mockWs,
      entity,
      onUpdate: (u) => updates.push(u),
    });

    capturedOnResult({ success: false, error: { code: 'unknown_command' } });
    await flushAsync();

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      type: 'daily',
      status: 'ready',
      source: 'attribute',
    });
    expect(updates[0].entries).toHaveLength(2);
  });

  it('reports unsupported when Home Assistant says the entity does not support that forecast type', async () => {
    let capturedOnResult;
    const mockWs = {
      isConnected: () => true,
      subscribeMessage: jest.fn((_payload, _onEvent, options) => {
        capturedOnResult = options.onResult;
        return jest.fn();
      }),
      callServiceWithResponse: jest.fn().mockRejectedValue(
        Object.assign(new Error('Entity weather.home does not support hourly forecast'), {
          code: 'not_supported',
        })
      ),
    };

    const updates = [];
    forecast.subscribeWeatherForecast('weather.home', 'hourly', {
      websocket: mockWs,
      entity: { entity_id: 'weather.home', attributes: {} },
      onUpdate: (u) => updates.push(u),
    });

    capturedOnResult({
      success: false,
      error: { code: 'not_supported', message: 'Not supported' },
    });
    await flushAsync();

    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      type: 'hourly',
      status: 'unsupported',
      source: 'none',
      entries: [],
    });
  });

  it('reports offline when disconnected and no legacy attribute is present', async () => {
    const mockWs = {
      isConnected: () => false,
      subscribeMessage: jest.fn(),
      callServiceWithResponse: jest.fn(),
    };

    const updates = [];
    forecast.subscribeWeatherForecast('weather.home', 'hourly', {
      websocket: mockWs,
      entity: { entity_id: 'weather.home', attributes: {} },
      onUpdate: (u) => updates.push(u),
    });
    await flushAsync();

    expect(mockWs.subscribeMessage).not.toHaveBeenCalled();
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      type: 'hourly',
      status: 'offline',
      source: 'none',
      entries: [],
    });
  });

  it('subscribes to both hourly and daily forecasts and disposes both together', () => {
    const unsubs = [];
    const mockWs = {
      isConnected: () => true,
      subscribeMessage: jest.fn(() => {
        const fn = jest.fn();
        unsubs.push(fn);
        return fn;
      }),
    };

    const dispose = forecast.subscribeWeatherForecasts('weather.home', {
      websocket: mockWs,
      onUpdate: jest.fn(),
    });

    expect(mockWs.subscribeMessage).toHaveBeenCalledTimes(2);
    expect(mockWs.subscribeMessage.mock.calls.map((c) => c[0].forecast_type)).toEqual([
      'hourly',
      'daily',
    ]);

    dispose();
    expect(unsubs).toHaveLength(2);
    expect(unsubs[0]).toHaveBeenCalledTimes(1);
    expect(unsubs[1]).toHaveBeenCalledTimes(1);
  });
});

describe('weather forecast dialog UI integration', () => {
  let subscriptions;

  beforeEach(() => {
    jest.clearAllMocks();
    subscriptions = [];
    document.body.innerHTML = `${forecastModalHtml}${configModalHtml}`;

    state.setConfig({
      homeAssistant: { url: 'http://ha.local', token: 'token' },
      selectedWeatherEntity: 'weather.home',
      ui: { timeFormat: '24-hour' },
    });
    state.setUnitSystem({ temperature: '°C', wind_speed: 'm/s', precipitation: 'mm' });
    state.setStates({
      'weather.home': {
        entity_id: 'weather.home',
        state: 'partlycloudy',
        attributes: {
          friendly_name: 'Home Weather',
          temperature: 21.4,
          humidity: 58,
          wind_speed: 5,
        },
      },
      'weather.cabin': {
        entity_id: 'weather.cabin',
        state: 'rainy',
        attributes: {
          friendly_name: 'Cabin Weather',
          temperature: 12.2,
          humidity: 82,
          wind_speed: 8,
        },
      },
    });

    websocket.isConnected.mockReturnValue(true);
    websocket.subscribeMessage.mockImplementation((payload, onEvent, options) => {
      const record = {
        payload,
        onEvent,
        onResult: options?.onResult,
        unsub: jest.fn(),
      };
      subscriptions.push(record);
      return record.unsub;
    });
    websocket.callServiceWithResponse.mockRejectedValue(new Error('Not used'));
  });

  afterEach(() => {
    ui.closeWeatherForecastDialog();
  });

  it('opens the dialog, renders current summary plus hourly and daily forecasts, and cleans up on close', () => {
    const onOpenPicker = jest.fn();
    ui.openWeatherForecastDialog({ onOpenPicker });

    const modal = document.getElementById('weather-forecast-modal');
    expect(modal.classList.contains('hidden')).toBe(false);
    expect(document.getElementById('weather-forecast-entity-name').textContent).toBe(
      'Home Weather'
    );
    expect(document.getElementById('weather-forecast-current-temp').textContent).toBe('21°C');
    expect(document.getElementById('weather-forecast-current-condition').textContent).toBe(
      'Partly cloudy'
    );
    expect(document.getElementById('weather-forecast-current-humidity').textContent).toBe('58%');
    expect(document.getElementById('weather-forecast-current-wind').textContent).toBe(
      '18\u00a0km/h'
    );

    // Initial loading state is visible before forecast events arrive.
    expect(document.getElementById('weather-forecast-panel-hourly').textContent).toContain(
      'Loading forecast...'
    );

    const hourlySub = subscriptions.find((s) => s.payload.forecast_type === 'hourly');
    const dailySub = subscriptions.find((s) => s.payload.forecast_type === 'daily');
    expect(hourlySub).toBeTruthy();
    expect(dailySub).toBeTruthy();

    hourlySub.onResult({ success: true });
    hourlySub.onEvent({
      type: 'hourly',
      forecast: [
        {
          datetime: new Date(2026, 5, 10, 15, 0, 0).toISOString(),
          condition: 'sunny',
          temperature: 22.3,
          precipitation_probability: 15,
        },
        {
          datetime: new Date(2026, 5, 10, 16, 0, 0).toISOString(),
          condition: 'rainy',
          temperature: 20.1,
          precipitation_probability: 70,
        },
      ],
    });

    const hourlyItems = document.querySelectorAll('.weather-forecast-hourly-item');
    expect(hourlyItems).toHaveLength(2);
    expect(hourlyItems[0].querySelector('.weather-forecast-hourly-time').textContent).toBe('15:00');
    expect(hourlyItems[0].querySelector('.weather-forecast-hourly-temp').textContent).toBe('22°C');
    expect(hourlyItems[1].querySelector('.weather-forecast-precip-value').textContent).toBe('70%');

    dailySub.onResult({ success: true });
    dailySub.onEvent({
      type: 'daily',
      forecast: [
        {
          datetime: '2026-06-10',
          condition: 'partlycloudy',
          temperature: 24,
          templow: 13,
          precipitation_probability: 20,
        },
        {
          datetime: '2026-06-11',
          condition: 'rainy',
          temperature: 18,
          templow: 10,
          precipitation_probability: 80,
        },
      ],
    });

    // Switch to Daily tab.
    document.getElementById('weather-forecast-tab-daily').click();
    expect(document.getElementById('weather-forecast-panel-hourly').hidden).toBe(true);
    expect(document.getElementById('weather-forecast-panel-daily').hidden).toBe(false);

    const dailyRows = document.querySelectorAll('.weather-forecast-daily-row');
    expect(dailyRows).toHaveLength(2);
    expect(dailyRows[0].querySelector('.weather-forecast-daily-low').textContent).toBe('13°C');
    expect(dailyRows[0].querySelector('.weather-forecast-daily-high').textContent).toBe('24°C');
    expect(dailyRows[1].querySelector('.weather-forecast-precip-value').textContent).toBe('80%');

    // Change weather source button invokes picker callback.
    document.getElementById('weather-forecast-change-source').click();
    expect(onOpenPicker).toHaveBeenCalledTimes(1);

    // Closing via header close button unsubscribes both live subscriptions.
    document.getElementById('close-weather-forecast').click();
    expect(modal.classList.contains('hidden')).toBe(true);
    expect(hourlySub.unsub).toHaveBeenCalledTimes(1);
    expect(dailySub.unsub).toHaveBeenCalledTimes(1);
  });

  it('auto-switches to daily forecast when hourly is unsupported and daily succeeds', async () => {
    websocket.callServiceWithResponse.mockRejectedValue(
      Object.assign(new Error('Entity does not support hourly forecast'), {
        code: 'not_supported',
      })
    );

    ui.openWeatherForecastDialog();

    const hourlySub = subscriptions.find((s) => s.payload.forecast_type === 'hourly');
    const dailySub = subscriptions.find((s) => s.payload.forecast_type === 'daily');

    hourlySub.onResult({
      success: false,
      error: { code: 'not_supported', message: 'Not supported' },
    });
    dailySub.onResult({ success: true });
    dailySub.onEvent({
      type: 'daily',
      forecast: [{ datetime: '2026-06-10', condition: 'sunny', temperature: 25, templow: 14 }],
    });
    await flushAsync();

    expect(
      document.getElementById('weather-forecast-tab-daily').getAttribute('aria-selected')
    ).toBe('true');
    expect(document.getElementById('weather-forecast-panel-daily').hidden).toBe(false);
    expect(document.getElementById('weather-forecast-panel-hourly').textContent).toContain(
      'Hourly forecast is not available for this weather source.'
    );
  });

  it('re-subscribes when the selected weather source changes while the dialog is open', () => {
    ui.openWeatherForecastDialog();
    const initialSubs = [...subscriptions];
    expect(initialSubs).toHaveLength(2);

    state.setConfig({
      ...state.CONFIG,
      selectedWeatherEntity: 'weather.cabin',
    });
    ui.updateWeatherFromHA();

    expect(initialSubs[0].unsub).toHaveBeenCalledTimes(1);
    expect(initialSubs[1].unsub).toHaveBeenCalledTimes(1);
    expect(subscriptions).toHaveLength(4);
    expect(subscriptions[2].payload.entity_id).toBe('weather.cabin');
    expect(document.getElementById('weather-forecast-entity-name').textContent).toBe(
      'Cabin Weather'
    );
    expect(document.getElementById('weather-forecast-current-temp').textContent).toBe('12°C');
  });

  it('renders a clear empty state when no weather entity is available', () => {
    state.setStates({});
    state.setConfig({
      homeAssistant: { url: 'http://ha.local', token: 'token' },
      selectedWeatherEntity: null,
      ui: {},
    });

    ui.openWeatherForecastDialog();

    expect(subscriptions).toHaveLength(0);
    expect(document.getElementById('weather-forecast-current-temp').textContent).toBe('--°');
    expect(document.getElementById('weather-forecast-panel-hourly').textContent).toContain(
      'No weather entity available. Choose a weather source to view forecasts.'
    );
  });
});
