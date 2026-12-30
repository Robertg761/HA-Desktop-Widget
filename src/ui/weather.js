/** Choose the weather entity and manage its forecast subscription and visual effects. */
import state from '../state.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import * as uiUtils from '../ui-utils.js';
import * as dialogs from '../dialogs.js';
import { t } from '../i18n.js';
import { compareNames, formatMeasurement, formatPercent } from '../format.js';
import {
  createWeatherIcon,
  getWeatherConditionLabel,
  normalizeWeatherCondition,
  renderWeatherIcon,
} from '../weather-icons.js';
import {
  computeDailyTemperatureBounds,
  formatDailyDateLabel,
  formatForecastPrecipitation,
  formatForecastPrecipitationProbability,
  formatForecastTemperature,
  formatForecastWindSpeed,
  formatHourlyTimeLabel,
  resolveWeatherUnits,
  subscribeWeatherForecasts,
} from '../weather-forecast.js';
import { entityIconMarkup, setLineIconContent } from '../entity-icons.js';
import { bindTabListKeyboard, getNextTabIndex, syncRovingTabIndex } from '../tab-navigation.js';
import { persistAuthoritativeConfig } from './dashboard-config.js';
import { refreshVisibleEntityCache } from './callbacks.js';

const WEATHER_UNAVAILABLE_STATES = new Set(['unknown', 'unavailable']);

function getDefaultWeatherEntity() {
  const weatherEntities = Object.values(state.STATES || {}).filter(
    (entity) => typeof entity?.entity_id === 'string' && entity.entity_id.startsWith('weather.')
  );
  if (!weatherEntities.length) return null;
  const availableWeatherEntities = weatherEntities.filter(
    (entity) => !WEATHER_UNAVAILABLE_STATES.has(String(entity.state || '').toLowerCase())
  );
  const candidates = availableWeatherEntities.length ? availableWeatherEntities : weatherEntities;
  candidates.sort((a, b) =>
    compareNames(utils.getEntityDisplayName(a), utils.getEntityDisplayName(b))
  );
  return candidates[0];
}

function getDefaultWeatherEntityId() {
  return getDefaultWeatherEntity()?.entity_id || null;
}

function resolveSelectedWeatherEntityId() {
  const selectedWeatherEntity = state.CONFIG?.selectedWeatherEntity;
  const selectedEntity = selectedWeatherEntity ? state.STATES?.[selectedWeatherEntity] : null;
  if (
    typeof selectedEntity?.entity_id === 'string' &&
    selectedEntity.entity_id.startsWith('weather.') &&
    !WEATHER_UNAVAILABLE_STATES.has(String(selectedEntity.state || '').toLowerCase())
  ) {
    return selectedWeatherEntity;
  }
  return getDefaultWeatherEntityId();
}

// --- Weather ---
// A reading Home Assistant did not send is missing, not zero: an offline integration clears the
// attributes, and some never report humidity or wind.
function readWeatherNumber(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function updateWeatherFromHA() {
  try {
    const selectedWeatherEntityId = resolveSelectedWeatherEntityId();
    const weatherEntity = selectedWeatherEntityId ? state.STATES?.[selectedWeatherEntityId] : null;
    if (!weatherEntity) {
      syncOpenWeatherForecastDialog();
      return;
    }

    const tempEl = document.getElementById('weather-temp');
    const conditionEl = document.getElementById('weather-condition');
    const humidityEl = document.getElementById('weather-humidity');
    const windEl = document.getElementById('weather-wind');
    const iconEl = document.getElementById('weather-icon');

    // Use Home Assistant's global unit system (from config)
    const tempUnit = state.UNIT_SYSTEM?.temperature || '°C';

    const temperature = readWeatherNumber(weatherEntity.attributes.temperature);
    const humidity = readWeatherNumber(weatherEntity.attributes.humidity);

    // Handle wind speed: trust entity's unit if provided, otherwise use HA system units
    let windSpeed = readWeatherNumber(weatherEntity.attributes.wind_speed);
    let windUnit;

    // Check if weather entity specifies its own wind_speed_unit (OpenWeatherMap and others do)
    const entityWindUnit = weatherEntity.attributes.wind_speed_unit;

    if (windSpeed === null) {
      windUnit = '';
    } else if (entityWindUnit) {
      // Entity provides its own unit - use it as-is
      windSpeed = Math.round(windSpeed);
      windUnit = entityWindUnit;
    } else {
      // Fall back to HA global unit system
      const haWindUnit = state.UNIT_SYSTEM?.wind_speed || 'm/s';
      const normalizedWindUnit = String(haWindUnit).trim().toLowerCase();

      if (normalizedWindUnit === 'm/s' || normalizedWindUnit === 'mps') {
        windSpeed = Math.round(windSpeed * 3.6);
        windUnit = 'km/h';
      } else {
        // Home Assistant already reports the value in its configured unit. Preserve km/h, mph,
        // knots, ft/s, and future units instead of treating every non-mph value as m/s.
        windSpeed = Math.round(windSpeed);
        windUnit = haWindUnit;
      }
    }

    if (tempEl) {
      tempEl.textContent =
        temperature === null ? '--°' : formatMeasurement(Math.round(temperature), tempUnit);
    }
    if (conditionEl) conditionEl.textContent = getWeatherConditionLabel(weatherEntity.state);
    if (humidityEl) {
      humidityEl.textContent = humidity === null ? '--' : formatPercent(humidity);
    }
    if (windEl) {
      windEl.textContent = windSpeed === null ? '--' : formatMeasurement(windSpeed, windUnit);
    }

    // Render a deterministic SVG for every Home Assistant weather condition.
    if (iconEl) {
      const normalizedCondition = normalizeWeatherCondition(weatherEntity.state);
      renderWeatherIcon(iconEl, normalizedCondition);
      iconEl.className = `weather-icon weather-icon-svg weather-icon-${normalizedCondition}`;
    }

    updateWeatherEffects();
    syncOpenWeatherForecastDialog();
  } catch (error) {
    console.error('Error updating weather:', error);
  }
}

const wiredWeatherForecastModals = new WeakSet();

const weatherForecastDialogState = {
  open: false,
  entityId: null,
  activeTab: 'hourly',
  userSelectedTab: false,
  dispose: null,
  onOpenPicker: null,
  hourly: { status: 'loading', entries: [], source: 'none', error: null },
  daily: { status: 'loading', entries: [], source: 'none', error: null },
};

function createPrecipDropletIcon() {
  const span = document.createElement('span');
  span.className = 'weather-forecast-precip-icon';
  span.setAttribute('aria-hidden', 'true');
  setLineIconContent(span, 'droplet');
  return span;
}

function stopWeatherForecastSubscription() {
  const dispose = weatherForecastDialogState.dispose;
  weatherForecastDialogState.dispose = null;
  if (typeof dispose === 'function') {
    dispose();
  }
}

function setActiveWeatherForecastTab(tab, { userInitiated = false } = {}) {
  const nextTab = tab === 'daily' ? 'daily' : 'hourly';
  weatherForecastDialogState.activeTab = nextTab;
  if (userInitiated) {
    weatherForecastDialogState.userSelectedTab = true;
  }

  const hourlyTab = document.getElementById('weather-forecast-tab-hourly');
  const dailyTab = document.getElementById('weather-forecast-tab-daily');
  const hourlyPanel = document.getElementById('weather-forecast-panel-hourly');
  const dailyPanel = document.getElementById('weather-forecast-panel-daily');

  const isHourly = nextTab === 'hourly';
  if (hourlyTab) {
    hourlyTab.classList.toggle('active', isHourly);
    hourlyTab.setAttribute('aria-selected', isHourly ? 'true' : 'false');
  }
  if (dailyTab) {
    dailyTab.classList.toggle('active', !isHourly);
    dailyTab.setAttribute('aria-selected', !isHourly ? 'true' : 'false');
  }
  const tabs = [hourlyTab, dailyTab].filter(Boolean);
  if (tabs.length) {
    syncRovingTabIndex(tabs, isHourly ? hourlyTab : dailyTab);
  }
  if (hourlyPanel) {
    hourlyPanel.classList.toggle('hidden', !isHourly);
    hourlyPanel.hidden = !isHourly;
  }
  if (dailyPanel) {
    dailyPanel.classList.toggle('hidden', isHourly);
    dailyPanel.hidden = isHourly;
  }
}

function updateWeatherForecastCurrentSummary(entity) {
  const entityNameEl = document.getElementById('weather-forecast-entity-name');
  const iconEl = document.getElementById('weather-forecast-current-icon');
  const tempEl = document.getElementById('weather-forecast-current-temp');
  const conditionEl = document.getElementById('weather-forecast-current-condition');
  const humidityEl = document.getElementById('weather-forecast-current-humidity');
  const windEl = document.getElementById('weather-forecast-current-wind');

  if (!entity) {
    if (entityNameEl) {
      entityNameEl.textContent = '';
      entityNameEl.hidden = true;
    }
    if (iconEl) {
      renderWeatherIcon(iconEl, 'unknown', { size: 48 });
      iconEl.className =
        'weather-icon weather-forecast-current-icon weather-icon-svg weather-icon-unknown';
    }
    if (tempEl) tempEl.textContent = '--°';
    if (conditionEl) conditionEl.textContent = '--';
    if (humidityEl) humidityEl.textContent = '--';
    if (windEl) windEl.textContent = '--';
    return;
  }

  const units = resolveWeatherUnits(entity, state.UNIT_SYSTEM);
  const temperature = readWeatherNumber(entity.attributes?.temperature);
  const humidity = readWeatherNumber(entity.attributes?.humidity);
  const normalizedCondition = normalizeWeatherCondition(entity.state);

  if (entityNameEl) {
    entityNameEl.textContent = utils.getEntityDisplayName(entity);
    entityNameEl.hidden = false;
  }
  if (iconEl) {
    renderWeatherIcon(iconEl, normalizedCondition, { size: 48 });
    iconEl.className = `weather-icon weather-forecast-current-icon weather-icon-svg weather-icon-${normalizedCondition}`;
  }
  if (tempEl) {
    tempEl.textContent =
      temperature === null ? '--°' : formatForecastTemperature(temperature, units.temperature);
  }
  if (conditionEl) {
    conditionEl.textContent = getWeatherConditionLabel(entity.state);
  }
  if (humidityEl) {
    humidityEl.textContent = humidity === null ? '--' : formatPercent(humidity);
  }
  if (windEl) {
    windEl.textContent = formatForecastWindSpeed(
      entity.attributes?.wind_speed,
      entity,
      state.UNIT_SYSTEM
    );
  }
}

function buildForecastStatusElement(message, { loading = false, showRetry = false } = {}) {
  const wrapper = document.createElement('div');
  wrapper.className = 'weather-forecast-state';
  if (loading) wrapper.setAttribute('role', 'status');

  if (loading) {
    const spinner = document.createElement('span');
    spinner.className = 'weather-forecast-spinner';
    spinner.setAttribute('aria-hidden', 'true');
    wrapper.appendChild(spinner);
  }

  const text = document.createElement('p');
  text.className = 'weather-forecast-state-text';
  text.textContent = message;
  wrapper.appendChild(text);

  if (showRetry) {
    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'btn btn-secondary btn-sm weather-forecast-retry-btn';
    retryBtn.dataset.focusKey = 'weather-forecast-retry';
    retryBtn.textContent = t('Retry');
    retryBtn.addEventListener('click', () => {
      startWeatherForecastSubscription(weatherForecastDialogState.entityId);
    });
    wrapper.appendChild(retryBtn);
  }

  return wrapper;
}

function buildForecastPrecipNode(entry, precipUnit) {
  const probText =
    entry.precipitationProbability !== null && entry.precipitationProbability > 0
      ? formatForecastPrecipitationProbability(entry.precipitationProbability)
      : '';
  const amountText =
    !probText && entry.precipitation !== null && entry.precipitation > 0
      ? formatForecastPrecipitation(entry.precipitation, precipUnit)
      : '';
  const valueText = probText || amountText;
  if (!valueText) return null;

  const badge = document.createElement('span');
  badge.className = 'weather-forecast-precip';
  badge.appendChild(createPrecipDropletIcon());
  const value = document.createElement('span');
  value.className = 'weather-forecast-precip-value';
  value.textContent = valueText;
  badge.appendChild(value);
  return badge;
}

function renderWeatherForecastPanel(type) {
  const panelEl = document.getElementById(
    type === 'hourly' ? 'weather-forecast-panel-hourly' : 'weather-forecast-panel-daily'
  );
  if (!panelEl) return;

  const entityId = weatherForecastDialogState.entityId;
  const entity = entityId ? state.STATES?.[entityId] : null;
  const slot = weatherForecastDialogState[type];

  dialogs.renderKeepingFocus(panelEl, () => {
    if (!entity) {
      panelEl.replaceChildren(
        buildForecastStatusElement(
          t('No weather entity available. Choose a weather source to view forecasts.')
        )
      );
      return;
    }

    if (slot.status === 'loading') {
      panelEl.replaceChildren(
        buildForecastStatusElement(t('Loading forecast...'), { loading: true })
      );
      return;
    }

    if (slot.status === 'offline') {
      panelEl.replaceChildren(
        buildForecastStatusElement(t('Connect to Home Assistant to view weather forecasts.'), {
          showRetry: true,
        })
      );
      return;
    }

    if (slot.status === 'unsupported') {
      panelEl.replaceChildren(
        buildForecastStatusElement(
          type === 'hourly'
            ? t('Hourly forecast is not available for this weather source.')
            : t('Daily forecast is not available for this weather source.')
        )
      );
      return;
    }

    if (slot.status === 'error') {
      panelEl.replaceChildren(
        buildForecastStatusElement(t('Could not load weather forecast.'), { showRetry: true })
      );
      return;
    }

    if (slot.status !== 'ready' || !slot.entries.length) {
      panelEl.replaceChildren(
        buildForecastStatusElement(t('No forecast data available for this weather source.'))
      );
      return;
    }

    const units = resolveWeatherUnits(entity, state.UNIT_SYSTEM);

    if (type === 'hourly') {
      const list = document.createElement('div');
      list.className = 'weather-forecast-hourly-list';
      list.setAttribute('role', 'list');

      slot.entries.forEach((entry) => {
        const item = document.createElement('div');
        item.className = 'weather-forecast-hourly-item';
        item.setAttribute('role', 'listitem');
        if (entry.conditionLabel && entry.conditionLabel !== '--') {
          item.title = entry.conditionLabel;
        }

        const timeEl = document.createElement('span');
        timeEl.className = 'weather-forecast-hourly-time';
        timeEl.textContent = formatHourlyTimeLabel(entry.datetime);

        const iconWrap = document.createElement('span');
        iconWrap.className = `weather-icon weather-icon-svg weather-icon-${entry.normalizedCondition} weather-forecast-entry-icon`;
        iconWrap.setAttribute('aria-hidden', 'true');
        iconWrap.appendChild(createWeatherIcon(entry.normalizedCondition, { size: 28 }));

        const tempEl = document.createElement('span');
        tempEl.className = 'weather-forecast-hourly-temp';
        tempEl.textContent = formatForecastTemperature(entry.temperature, units.temperature);

        item.append(timeEl, iconWrap, tempEl);

        const precipNode = buildForecastPrecipNode(entry, units.precipitation);
        if (precipNode) {
          item.appendChild(precipNode);
        }

        list.appendChild(item);
      });

      panelEl.replaceChildren(list);
      return;
    }

    const list = document.createElement('div');
    list.className = 'weather-forecast-daily-list';
    list.setAttribute('role', 'list');

    const bounds = computeDailyTemperatureBounds(slot.entries);
    const totalSpan = bounds ? bounds.max - bounds.min : 0;

    slot.entries.forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'weather-forecast-daily-row';
      row.setAttribute('role', 'listitem');

      const dayEl = document.createElement('span');
      dayEl.className = 'weather-forecast-daily-day';
      dayEl.textContent = formatDailyDateLabel(entry.datetime);

      const condWrap = document.createElement('span');
      condWrap.className = 'weather-forecast-daily-condition';
      const iconWrap = document.createElement('span');
      iconWrap.className = `weather-icon weather-icon-svg weather-icon-${entry.normalizedCondition} weather-forecast-entry-icon`;
      iconWrap.setAttribute('aria-hidden', 'true');
      iconWrap.appendChild(createWeatherIcon(entry.normalizedCondition, { size: 24 }));
      const condLabel = document.createElement('span');
      condLabel.className = 'weather-forecast-daily-condition-label';
      condLabel.textContent = entry.conditionLabel;
      condWrap.append(iconWrap, condLabel);

      const precipSlot = document.createElement('span');
      precipSlot.className = 'weather-forecast-daily-precip';
      const precipNode = buildForecastPrecipNode(entry, units.precipitation);
      if (precipNode) precipSlot.appendChild(precipNode);

      const tempsWrap = document.createElement('span');
      tempsWrap.className = 'weather-forecast-daily-temps';

      if (entry.templow !== null && entry.temperature !== null) {
        const lowValue = Math.min(entry.templow, entry.temperature);
        const highValue = Math.max(entry.templow, entry.temperature);

        const lowEl = document.createElement('span');
        lowEl.className = 'weather-forecast-daily-low';
        lowEl.textContent = formatForecastTemperature(lowValue, units.temperature);

        const track = document.createElement('span');
        track.className = 'weather-forecast-temp-track';
        track.setAttribute('aria-hidden', 'true');
        const fill = document.createElement('span');
        fill.className = 'weather-forecast-temp-fill';
        if (bounds && totalSpan > 0) {
          const startPct = Math.max(0, Math.min(100, ((lowValue - bounds.min) / totalSpan) * 100));
          const widthPct = Math.max(
            12,
            Math.min(100 - startPct, ((highValue - lowValue) / totalSpan) * 100)
          );
          fill.style.insetInlineStart = `${startPct.toFixed(1)}%`;
          fill.style.width = `${widthPct.toFixed(1)}%`;
        } else {
          fill.style.insetInlineStart = '0%';
          fill.style.width = '100%';
        }
        track.appendChild(fill);

        const highEl = document.createElement('span');
        highEl.className = 'weather-forecast-daily-high';
        highEl.textContent = formatForecastTemperature(highValue, units.temperature);

        tempsWrap.append(lowEl, track, highEl);
      } else {
        const singleTemp = document.createElement('span');
        singleTemp.className = 'weather-forecast-daily-high';
        singleTemp.textContent = formatForecastTemperature(
          entry.temperature ?? entry.templow,
          units.temperature
        );
        tempsWrap.appendChild(singleTemp);
      }

      row.append(dayEl, condWrap, precipSlot, tempsWrap);
      list.appendChild(row);
    });

    panelEl.replaceChildren(list);
  });
}

function maybeAutoSwitchWeatherForecastTab() {
  if (weatherForecastDialogState.userSelectedTab) return;
  const active = weatherForecastDialogState.activeTab;
  const other = active === 'hourly' ? 'daily' : 'hourly';
  const activeStatus = weatherForecastDialogState[active].status;
  const otherStatus = weatherForecastDialogState[other].status;
  const activeUnavailable =
    activeStatus === 'unsupported' || activeStatus === 'empty' || activeStatus === 'error';
  if (activeUnavailable && otherStatus === 'ready') {
    setActiveWeatherForecastTab(other, { userInitiated: false });
  }
}

function startWeatherForecastSubscription(entityId) {
  stopWeatherForecastSubscription();
  weatherForecastDialogState.entityId = entityId || null;
  const entity = entityId ? state.STATES?.[entityId] : null;

  updateWeatherForecastCurrentSummary(entity);

  if (!entityId || !entity) {
    weatherForecastDialogState.hourly = {
      status: 'empty',
      entries: [],
      source: 'none',
      error: null,
    };
    weatherForecastDialogState.daily = {
      status: 'empty',
      entries: [],
      source: 'none',
      error: null,
    };
    renderWeatherForecastPanel('hourly');
    renderWeatherForecastPanel('daily');
    return;
  }

  weatherForecastDialogState.hourly = {
    status: 'loading',
    entries: [],
    source: 'none',
    error: null,
  };
  weatherForecastDialogState.daily = {
    status: 'loading',
    entries: [],
    source: 'none',
    error: null,
  };
  renderWeatherForecastPanel('hourly');
  renderWeatherForecastPanel('daily');

  weatherForecastDialogState.dispose = subscribeWeatherForecasts(entityId, {
    websocket,
    entity,
    onUpdate: (update) => {
      if (!weatherForecastDialogState.open || weatherForecastDialogState.entityId !== entityId) {
        return;
      }
      if (update.type === 'hourly' || update.type === 'daily') {
        weatherForecastDialogState[update.type] = {
          status: update.status,
          entries: update.entries || [],
          source: update.source || 'none',
          error: update.error || null,
        };
        renderWeatherForecastPanel(update.type);
        maybeAutoSwitchWeatherForecastTab();
      }
    },
  });
}

function syncOpenWeatherForecastDialog() {
  if (!weatherForecastDialogState.open) return;
  const nextEntityId = resolveSelectedWeatherEntityId();
  if (nextEntityId !== weatherForecastDialogState.entityId) {
    weatherForecastDialogState.userSelectedTab = false;
    startWeatherForecastSubscription(nextEntityId);
    return;
  }
  const entity = nextEntityId ? state.STATES?.[nextEntityId] : null;
  updateWeatherForecastCurrentSummary(entity);
}

function ensureWeatherForecastControlsWired(modal) {
  if (!modal || wiredWeatherForecastModals.has(modal)) return;
  wiredWeatherForecastModals.add(modal);

  const closeHeaderBtn = document.getElementById('close-weather-forecast');
  if (closeHeaderBtn) {
    closeHeaderBtn.addEventListener('click', () => closeWeatherForecastDialog());
  }
  const closeFooterBtn = document.getElementById('weather-forecast-close-footer');
  if (closeFooterBtn) {
    closeFooterBtn.addEventListener('click', () => closeWeatherForecastDialog());
  }
  const changeSourceBtn = document.getElementById('weather-forecast-change-source');
  if (changeSourceBtn) {
    changeSourceBtn.addEventListener('click', () => {
      if (typeof weatherForecastDialogState.onOpenPicker === 'function') {
        weatherForecastDialogState.onOpenPicker();
        return;
      }
      const configModal = document.getElementById('weather-config-modal');
      if (!configModal) return;
      populateWeatherEntitiesList();
      dialogs.openDialog(configModal);
    });
  }

  const tabsEl = document.getElementById('weather-forecast-tabs');
  if (tabsEl) {
    bindTabListKeyboard(tabsEl, '[role="tab"]', { orientation: 'horizontal' });
    tabsEl.addEventListener('click', (event) => {
      const tabBtn = event.target?.closest?.('[role="tab"]');
      if (!tabBtn) return;
      const tabName = tabBtn.dataset.forecastTab;
      if (tabName === 'hourly' || tabName === 'daily') {
        setActiveWeatherForecastTab(tabName, { userInitiated: true });
      }
    });
  }
}

function closeWeatherForecastDialog() {
  stopWeatherForecastSubscription();
  weatherForecastDialogState.open = false;
  weatherForecastDialogState.entityId = null;
  const modal = document.getElementById('weather-forecast-modal');
  if (modal) {
    void dialogs.closeDialog(modal);
  }
}

function openWeatherForecastDialog({ onOpenPicker = null } = {}) {
  const modal = document.getElementById('weather-forecast-modal');
  if (!modal) return;
  ensureWeatherForecastControlsWired(modal);
  weatherForecastDialogState.open = true;
  weatherForecastDialogState.onOpenPicker = onOpenPicker;
  weatherForecastDialogState.userSelectedTab = false;
  setActiveWeatherForecastTab('hourly', { userInitiated: false });

  const entityId = resolveSelectedWeatherEntityId();
  startWeatherForecastSubscription(entityId);

  dialogs.openDialog(modal, {
    dismiss: () => closeWeatherForecastDialog(),
  });
}

function getWeatherEffectForState(condition) {
  if (!condition) return null;
  const cond = condition.toLowerCase();
  if (cond.includes('storm') || cond.includes('thunder') || cond.includes('lightning')) {
    return 'stormy';
  } else if (cond.includes('snow') || cond.includes('hail') || cond.includes('sleet')) {
    // Before rain: 'snowy-rainy' is snow with rain in it.
    return 'snowy';
  } else if (cond.includes('rain') || cond.includes('drizzle') || cond.includes('pouring')) {
    return 'rainy';
  } else if (
    cond.includes('cloud') ||
    cond.includes('fog') ||
    cond.includes('mist') ||
    cond.includes('haze') ||
    cond.includes('wind') ||
    cond.includes('dust') ||
    cond.includes('sand') ||
    cond.includes('smoke') ||
    cond.includes('ash') ||
    cond.includes('squall') ||
    cond.includes('exceptional')
  ) {
    return 'cloudy';
  } else if (cond.includes('night')) {
    // The sun scene is a day sky. A clear night, an offline entity and a state the widget does not
    // know (below) have no effect rather than a warm glow.
    return null;
  } else if (cond.includes('sun') || cond.includes('clear') || cond.includes('stable')) {
    return 'sunny';
  }
  return null;
}

function updateWeatherEffects(previewEnabled, previewOverride) {
  if (!window.weatherEffects) return;

  const uiConfig = state.CONFIG?.ui || {};

  // The effects live behind the glass; the solid panel Windows without acrylic gets would hide them.
  const enabled =
    state.CONFIG?.frostedGlass &&
    uiUtils.isFrostedGlassAvailable(state.CONFIG) &&
    (previewEnabled !== undefined ? !!previewEnabled : !!uiConfig.weatherEffectsEnabled);
  const override =
    previewOverride !== undefined ? previewOverride : uiConfig.weatherOverride || 'auto';

  if (!enabled) {
    window.weatherEffects.setEffect(null);
    return;
  }

  if (override !== 'auto') {
    window.weatherEffects.setEffect(override);
    return;
  }

  // Get current HA weather state
  const selectedWeatherEntityId = resolveSelectedWeatherEntityId();
  const weatherEntity = selectedWeatherEntityId ? state.STATES?.[selectedWeatherEntityId] : null;
  if (!weatherEntity) {
    window.weatherEffects.setEffect(null);
    return;
  }

  const condition = weatherEntity.state;
  const effect = getWeatherEffectForState(condition);
  window.weatherEffects.setEffect(effect);
}

function populateWeatherEntitiesList() {
  try {
    const list = document.getElementById('weather-entities-list');
    const currentNameEl = document.getElementById('current-weather-name');
    if (!list) return;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', t('Weather entities'));

    // Clear returns the card to the first available entity, so it has nothing to do until one has
    // been picked. aria-disabled keeps it focusable, like the other buttons that wait.
    document
      .getElementById('clear-weather')
      ?.setAttribute('aria-disabled', state.CONFIG.selectedWeatherEntity ? 'false' : 'true');

    const weatherEntities = Object.values(state.STATES || {})
      .filter((e) => e.entity_id.startsWith('weather.'))
      .sort((a, b) => compareNames(utils.getEntityDisplayName(a), utils.getEntityDisplayName(b)));

    // Rebuilding the list after a pick would otherwise drop focus to <body>, out of the dialog.
    const focusedEntityId = list.contains(document.activeElement)
      ? document.activeElement.closest('.entity-item')?.dataset.weatherEntityId
      : null;
    list.innerHTML = '';

    if (weatherEntities.length === 0) {
      // Connected, an empty list is Home Assistant's: it has no weather integration. Only before
      // that is the connection what to check.
      list.innerHTML = `<div class="no-entities-message">${utils.escapeHtml(
        websocket.isConnected()
          ? t(
              'Home Assistant has no weather entities. Add a weather integration, then reopen this list.'
            )
          : t("No weather entities available. Make sure you're connected to Home Assistant.")
      )}</div>`;
      if (currentNameEl) {
        currentNameEl.textContent = t('None available');
        currentNameEl.dataset.state = 'none';
      }
      return;
    }

    const selectedEntityId = state.CONFIG.selectedWeatherEntity;

    // Update current weather name display. A chosen entity is named and nothing more: its row in
    // the list above already carries the "Selected" badge, and the label says it is the current one.
    if (currentNameEl) {
      if (selectedEntityId && state.STATES[selectedEntityId]) {
        currentNameEl.textContent = utils.getEntityDisplayName(state.STATES[selectedEntityId]);
        currentNameEl.dataset.state = 'selected';
      } else {
        // Find the actual fallback entity being used (alphabetically first)
        const fallbackEntity = Object.values(state.STATES)
          .filter((e) => e.entity_id.startsWith('weather.'))
          .sort((a, b) =>
            compareNames(utils.getEntityDisplayName(a), utils.getEntityDisplayName(b))
          )[0];

        if (fallbackEntity) {
          currentNameEl.textContent = t('{{name}} (auto-detected)', {
            name: utils.getEntityDisplayName(fallbackEntity),
          });
          currentNameEl.dataset.state = 'auto';
        } else {
          currentNameEl.textContent = t('None available');
          currentNameEl.dataset.state = 'none';
        }
      }
    }

    weatherEntities.forEach((entity) => {
      const entityId = entity.entity_id;
      const isSelected = entityId === selectedEntityId;

      const item = document.createElement('div');
      item.className = 'entity-item' + (isSelected ? ' selected' : '');
      item.setAttribute('role', 'option');
      item.setAttribute('tabindex', '0');
      item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      item.dataset.weatherEntityId = entityId;

      const displayName = utils.getEntityDisplayName(entity);

      item.innerHTML = `
        <div class="entity-item-main">
          <span class="entity-icon" aria-hidden="true">${entityIconMarkup(entity)}</span>
          <div class="entity-item-info">
            <span class="entity-name">${utils.escapeHtml(displayName)}</span>
            <span class="entity-id">${utils.escapeHtml(entityId)}</span>
          </div>
        </div>
        ${isSelected ? `<span class="selected-badge">${utils.escapeHtml(t('✓ Selected'))}</span>` : ''}
      `;
      // Show each entity's current condition, like the weather card, unless it has its own icon.
      if (!state.CONFIG?.customEntityIcons?.[entityId] && !entity.attributes?.icon) {
        const iconEl = item.querySelector('.entity-icon');
        const condition = normalizeWeatherCondition(entity.state);
        // The card's classes carry the colours for each condition.
        iconEl.classList.add('weather-icon', 'weather-icon-svg', `weather-icon-${condition}`);
        renderWeatherIcon(iconEl, condition, { size: 24 });
      }

      // Add click handler to select this entity
      item.onclick = () => {
        selectWeatherEntity(entityId);
      };
      item.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectWeatherEntity(entityId);
          return;
        }
        // A listbox is one Tab stop; the arrows, Home and End move between its options.
        const options = [...list.querySelectorAll('[role="option"]')];
        const next =
          options[
            getNextTabIndex(options.indexOf(item), options.length, event.key, {
              orientation: 'vertical',
            })
          ];
        if (!next || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        syncRovingTabIndex(options, next);
        next.focus();
      });

      item.style.cursor = 'pointer';

      list.appendChild(item);
      if (entityId === focusedEntityId) item.focus();
    });
    const options = [...list.querySelectorAll('[role="option"]')];
    syncRovingTabIndex(
      options,
      options.find((option) => option === document.activeElement) ||
        options.find((option) => option.dataset.weatherEntityId === selectedEntityId)
    );
  } catch (error) {
    console.error('Error populating weather entities list:', error);
  }
}

async function selectWeatherEntity(entityId) {
  try {
    await persistAuthoritativeConfig({
      selectedWeatherEntity: entityId,
    });
    refreshVisibleEntityCache();

    // Refresh weather display
    updateWeatherFromHA();

    // Refresh the list to update selection highlight
    populateWeatherEntitiesList();

    // Show success toast
    const entity = state.STATES[entityId];
    if (entity) {
      dialogs.showToast(
        t('Weather entity set to {{name}}', { name: utils.getEntityDisplayName(entity) }),
        'success',
        2000
      );
    }
  } catch (error) {
    console.error('Error selecting weather entity:', error);
    if (error?.result?.config?.homeAssistant) {
      refreshVisibleEntityCache();
      updateWeatherFromHA();
      populateWeatherEntitiesList();
    }
    dialogs.showToast(t('Failed to save weather entity selection'), 'error', 3000);
  }
}

export {
  resolveSelectedWeatherEntityId,
  updateWeatherFromHA,
  closeWeatherForecastDialog,
  openWeatherForecastDialog,
  getWeatherEffectForState,
  updateWeatherEffects,
  populateWeatherEntitiesList,
  selectWeatherEntity,
};
