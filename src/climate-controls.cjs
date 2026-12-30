function finiteAttribute(attributes, name) {
  const value = attributes[name];
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// What Home Assistant steps a target by when the integration publishes no step of its own: a
// whole degree in Fahrenheit, half a degree otherwise. Offering 71.5°F to a thermostat that takes
// whole degrees has it round the value or reject the command.
function getDefaultTemperatureStep(unit) {
  return typeof unit === 'string' && /f/i.test(unit) ? 1 : 0.5;
}

/**
 * @param {import('../types/ha').HaEntity | null} entity - A climate entity.
 * @param {{unit?: string}} [options] - The temperature unit Home Assistant is configured with
 *   (its unit system's `temperature`), which sets the default step.
 */
function getClimateControlCapabilities(entity, { unit = '' } = {}) {
  const attributes = entity?.attributes || {};
  const modes = (name) => [
    ...new Set(
      (Array.isArray(attributes[name]) ? attributes[name] : [])
        .filter((value) => typeof value === 'string' && value.trim())
        .map((value) => value.trim())
    ),
  ];
  const minTemp = finiteAttribute(attributes, 'min_temp');
  const maxTemp = finiteAttribute(attributes, 'max_temp');
  const targetTemp = finiteAttribute(attributes, 'temperature');
  const targetLow = finiteAttribute(attributes, 'target_temp_low');
  const targetHigh = finiteAttribute(attributes, 'target_temp_high');
  const features = finiteAttribute(attributes, 'supported_features');
  const supports = (flag) => features === null || (features & flag) === flag;
  const validBounds = minTemp !== null && maxTemp !== null && minTemp < maxTemp;
  const rangeMode =
    entity?.state === 'heat_cool' ||
    (targetTemp === null && targetLow !== null && targetHigh !== null);
  const step =
    finiteAttribute(attributes, 'target_temp_step') ??
    finiteAttribute(attributes, 'target_temperature_step') ??
    finiteAttribute(attributes, 'temperature_step');
  const swingModes = modes('swing_modes');
  const targetHumidity = finiteAttribute(attributes, 'humidity');
  // HA's defaults when an integration gives no bounds: 0 to 100.
  const minHumidity = finiteAttribute(attributes, 'min_humidity') ?? 0;
  const maxHumidity = finiteAttribute(attributes, 'max_humidity') ?? 100;
  const validHumidityBounds = minHumidity < maxHumidity;
  return {
    currentTemp: finiteAttribute(attributes, 'current_temperature'),
    targetTemp,
    targetLow,
    targetHigh,
    minTemp,
    maxTemp,
    temperatureStep:
      step !== null && step > 0 && step <= Math.max(1, (maxTemp || 0) - (minTemp || 0))
        ? step
        : getDefaultTemperatureStep(unit),
    canSetTemperature: !rangeMode && supports(1) && targetTemp !== null && validBounds,
    canSetRange:
      rangeMode &&
      supports(2) &&
      validBounds &&
      targetLow !== null &&
      targetHigh !== null &&
      targetLow >= minTemp &&
      targetHigh <= maxTemp &&
      targetLow <= targetHigh,
    // HA's TARGET_HUMIDITY (4) and SWING_MODE (32); a thermostat that publishes no flags is judged
    // by whether it shows the attribute.
    canSetHumidity: supports(4) && targetHumidity !== null && validHumidityBounds,
    targetHumidity,
    minHumidity,
    maxHumidity,
    canSetSwingMode: supports(32) && swingModes.length > 0,
    swingModes,
    swingMode: typeof attributes.swing_mode === 'string' ? attributes.swing_mode : '',
    hvacModes: modes('hvac_modes'),
    fanModes: modes('fan_modes'),
    presetModes: modes('preset_modes'),
  };
}

module.exports = { getClimateControlCapabilities, getDefaultTemperatureStep };
