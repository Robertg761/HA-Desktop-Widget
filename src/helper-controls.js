// HA's feature flags apply per entity, even when its domain exposes the service globally. A vacuum
// written before START and STOP existed advertises TURN_ON and TURN_OFF instead, and those stand in
// for Start and Stop when the newer ones are missing, as they do on its desktop pin.
const VACUUM_ACTIONS = [
  {
    label: 'Start',
    services: [
      { service: 'start', feature: 8192 },
      { service: 'turn_on', feature: 1 },
    ],
  },
  { label: 'Pause', services: [{ service: 'pause', feature: 4 }] },
  {
    label: 'Stop',
    services: [
      { service: 'stop', feature: 8 },
      { service: 'turn_off', feature: 2 },
    ],
  },
  { label: 'Return to base', services: [{ service: 'return_to_base', feature: 16 }] },
];

function getHelperActions(entity, services) {
  const domain = entity?.entity_id?.split('.')[0];
  if (domain === 'vacuum') {
    const features = Number(entity.attributes?.supported_features) || 0;
    return VACUUM_ACTIONS.flatMap(({ label, services: alternatives }) => {
      const usable = alternatives.find(
        ({ service, feature }) => services?.vacuum?.[service] && (features & feature) === feature
      );
      return usable ? [{ service: usable.service, label }] : [];
    });
  }
  let service = 'select_option';
  if (['number', 'input_number', 'text', 'input_text', 'date', 'time'].includes(domain))
    service = 'set_value';
  else if (domain === 'input_datetime') service = 'set_datetime';
  return services?.[domain]?.[service] ? [{ service, label: 'Apply' }] : [];
}

/** How a helper's dialog draws its field: a number, a choice, text, a date, a time, or both. */
function getHelperFieldKind(entity) {
  const domain = entity?.entity_id?.split('.')[0];
  if (['number', 'input_number'].includes(domain)) return 'number';
  if (['select', 'input_select'].includes(domain)) return 'select';
  if (['text', 'input_text'].includes(domain)) return 'text';
  if (domain === 'date') return 'date';
  if (domain === 'time') return 'time';
  if (domain === 'input_datetime') {
    const { has_date: hasDate, has_time: hasTime } = entity.attributes || {};
    if (hasDate && hasTime) return 'datetime';
    return hasTime ? 'time' : 'date';
  }
  return null;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}(:\d{2})?$/;

/**
 * The date and time a date, time or input_datetime entity holds now, as the strings its fields
 * take (an empty string for a part it has none of).
 */
function getHelperDateTimeParts(entity) {
  const raw = typeof entity?.state === 'string' ? entity.state.trim() : '';
  const domain = entity?.entity_id?.split('.')[0];
  if (domain === 'date') return { date: DATE_PATTERN.test(raw) ? raw : '', time: '' };
  if (domain === 'time') return { date: '', time: TIME_PATTERN.test(raw) ? raw.slice(0, 8) : '' };
  const [first = '', second = ''] = raw.split(/[ T]/);
  if (DATE_PATTERN.test(first)) {
    return { date: first, time: TIME_PATTERN.test(second) ? second.slice(0, 8) : '' };
  }
  return { date: '', time: TIME_PATTERN.test(first) ? first.slice(0, 8) : '' };
}

// The text a text entity's `pattern` attribute describes, which must match the whole value.
function matchesTextPattern(pattern, value) {
  if (typeof pattern !== 'string' || !pattern) return true;
  try {
    return new RegExp(`^(?:${pattern})$`).test(value);
  } catch {
    // A pattern this engine cannot read is Home Assistant's to enforce.
    return true;
  }
}

function getHelperServiceData(entity, value) {
  const domain = entity.entity_id.split('.')[0];
  if (['number', 'input_number'].includes(domain)) {
    if (String(value).trim() === '') return null;
    const number = Number(value);
    const { min, max, step } = entity.attributes || {};
    if (
      !Number.isFinite(number) ||
      (min != null && number < Number(min)) ||
      (max != null && number > Number(max))
    )
      return null;
    const increment = Number(step);
    if (increment > 0) {
      const steps = (number - (Number(min) || 0)) / increment;
      if (Math.abs(steps - Math.round(steps)) > 1e-7) return null;
    }
    return { entity_id: entity.entity_id, value: number };
  }
  if (['select', 'input_select'].includes(domain)) {
    return entity.attributes?.options?.includes(value)
      ? { entity_id: entity.entity_id, option: value }
      : null;
  }
  if (['text', 'input_text'].includes(domain)) {
    if (typeof value !== 'string') return null;
    const { min, max, pattern } = entity.attributes || {};
    if (
      (min != null && value.length < Number(min)) ||
      (max != null && Number(max) > 0 && value.length > Number(max)) ||
      !matchesTextPattern(pattern, value)
    )
      return null;
    return { entity_id: entity.entity_id, value };
  }
  if (domain === 'date') {
    return DATE_PATTERN.test(value) ? { entity_id: entity.entity_id, date: value } : null;
  }
  if (domain === 'time') {
    return TIME_PATTERN.test(value) ? { entity_id: entity.entity_id, time: value } : null;
  }
  if (domain === 'input_datetime') {
    const { has_date: hasDate, has_time: hasTime } = entity.attributes || {};
    if (!hasDate && !hasTime) return null;
    // A helper holding one part is filled from one field, which passes that part as a string.
    if (typeof value === 'string') value = hasDate ? { date: value } : { time: value };
    const data = { entity_id: entity.entity_id };
    if (hasDate) {
      if (!DATE_PATTERN.test(value?.date)) return null;
      data.date = value.date;
    }
    if (hasTime) {
      if (!TIME_PATTERN.test(value?.time)) return null;
      data.time = value.time;
    }
    return data;
  }
  return { entity_id: entity.entity_id };
}

export {
  getHelperActions,
  getHelperServiceData,
  getHelperFieldKind,
  getHelperDateTimeParts,
  matchesTextPattern,
};
