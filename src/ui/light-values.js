/** Resolve supported colour modes, presets and temperature bounds for lights. */
import { miredsToKelvin } from '../color-math.js';
import { clampRange } from './media-time.js';

const LIGHT_COLOR_MODES = new Set(['rgb', 'rgbw', 'rgbww', 'hs', 'xy']);

// The colours the light dialog offers, each with the name a screen reader and a tooltip use; a hex
// code is not something anyone can hear. The names are translated where they are read.
const LIGHT_COLOR_PRESETS = [
  { hex: '#FFB347', name: 'Amber' },
  { hex: '#FFD966', name: 'Yellow' },
  { hex: '#FFFFFF', name: 'White' },
  { hex: '#9FD8FF', name: 'Sky blue' },
  { hex: '#7C83FF', name: 'Indigo' },
  { hex: '#FF6B9D', name: 'Pink' },
];

function getLightColorTempRange(attributes = {}) {
  const minKelvinValue = Number(attributes.min_color_temp_kelvin);
  const maxKelvinValue = Number(attributes.max_color_temp_kelvin);
  if (
    Number.isFinite(minKelvinValue) &&
    Number.isFinite(maxKelvinValue) &&
    minKelvinValue > 0 &&
    maxKelvinValue > 0
  ) {
    return {
      min: Math.min(minKelvinValue, maxKelvinValue),
      max: Math.max(minKelvinValue, maxKelvinValue),
    };
  }

  const minFromMireds = miredsToKelvin(attributes.max_mireds);
  const maxFromMireds = miredsToKelvin(attributes.min_mireds);
  if (minFromMireds && maxFromMireds) {
    return {
      min: Math.min(minFromMireds, maxFromMireds),
      max: Math.max(minFromMireds, maxFromMireds),
    };
  }

  return { min: 2000, max: 6500 };
}

// The light's colour temperature, or null when it reports none: a light in RGB mode has no colour
// temperature, and the middle of the range is not one.
function getInitialLightColorTempKelvin(attributes = {}, range) {
  const kelvinValue = Number(attributes.color_temp_kelvin);
  if (Number.isFinite(kelvinValue) && kelvinValue > 0) {
    return clampRange(Math.round(kelvinValue), range.min, range.max);
  }

  const kelvinFromMireds = miredsToKelvin(attributes.color_temp);
  if (kelvinFromMireds) {
    return clampRange(kelvinFromMireds, range.min, range.max);
  }

  return null;
}

function getSupportedLightColorModes(attributes = {}) {
  return Array.isArray(attributes.supported_color_modes)
    ? attributes.supported_color_modes.map((mode) => String(mode))
    : [];
}

function supportsLightColor(attributes = {}) {
  return getSupportedLightColorModes(attributes).some((mode) => LIGHT_COLOR_MODES.has(mode));
}

function supportsLightColorTemp(attributes = {}) {
  return getSupportedLightColorModes(attributes).includes('color_temp');
}

export {
  LIGHT_COLOR_PRESETS,
  getLightColorTempRange,
  getInitialLightColorTempKelvin,
  supportsLightColor,
  supportsLightColorTemp,
};
