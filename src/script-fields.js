// Scripts that ask for fields. Home Assistant lists them in the service list under the script's
// object id (`services.script.night_mode.fields`); a script with none runs on one click, as ever.

// The selectors the form can fill. A field with another (entity, target, object...) is left out of
// the form, and a script that needs one of those cannot be filled in here.
const FORM_SELECTORS = new Set(['text', 'number', 'boolean', 'select']);

function getSelectorType(field) {
  const selector = field?.selector;
  if (!selector || typeof selector !== 'object') return 'text';
  return Object.keys(selector)[0] || 'text';
}

function normalizeOptions(options) {
  if (!Array.isArray(options)) return [];
  return options
    .map((option) => {
      if (option && typeof option === 'object') {
        const value = option.value == null ? '' : String(option.value);
        return value ? { value, label: String(option.label ?? value) } : null;
      }
      return option == null || option === ''
        ? null
        : { value: String(option), label: String(option) };
    })
    .filter(Boolean);
}

/**
 * The fields a script asks for, in the order Home Assistant lists them, or null when it asks for
 * none, or for one the form cannot fill in (so the script keeps its one-click run).
 * @param {Object|null} services - Home Assistant's service list.
 * @param {string} entityId - A script entity id.
 * @returns {Array<{key: string, label: string, description: string, type: string, required: boolean,
 *   defaultValue: *, options: Array, min: ?number, max: ?number, step: ?number, unit: string,
 *   multiline: boolean, secret: boolean}>|null}
 */
function getScriptFields(services, entityId) {
  const objectId = typeof entityId === 'string' ? entityId.split('.')[1] : '';
  const raw = objectId ? services?.script?.[objectId]?.fields : null;
  if (!raw || typeof raw !== 'object') return null;
  const fields = [];
  for (const [key, field] of Object.entries(raw)) {
    if (!field || typeof field !== 'object') continue;
    const type = getSelectorType(field);
    const required = field.required === true;
    if (!FORM_SELECTORS.has(type)) {
      if (required) return null;
      continue;
    }
    const config =
      field.selector?.[type] && typeof field.selector[type] === 'object'
        ? field.selector[type]
        : {};
    const options = type === 'select' ? normalizeOptions(config.options) : [];
    // A multiple-choice select sends a list, which this form does not build.
    if (type === 'select' && (config.multiple || !options.length)) {
      if (required) return null;
      continue;
    }
    const number = (value) =>
      value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
    fields.push({
      key,
      label: typeof field.name === 'string' && field.name.trim() ? field.name.trim() : key,
      description: typeof field.description === 'string' ? field.description : '',
      type,
      required,
      defaultValue: field.default,
      options,
      min: number(config.min),
      max: number(config.max),
      step: number(config.step),
      unit: typeof config.unit_of_measurement === 'string' ? config.unit_of_measurement : '',
      multiline: !!config.multiline,
      secret: config.type === 'password',
    });
  }
  return fields.length ? fields : null;
}

/** The value a field starts with: its default, or what a boolean, select or number begins at. */
function getFieldInitialValue(field) {
  const { defaultValue, type } = field;
  if (type === 'boolean') return defaultValue === true;
  if (type === 'select') {
    const preferred = defaultValue == null ? '' : String(defaultValue);
    return field.options.some((option) => option.value === preferred) ? preferred : '';
  }
  return defaultValue == null ? '' : String(defaultValue);
}

/**
 * The service data for a filled-in form.
 * @param {Array} fields - From getScriptFields.
 * @param {Object} values - The form's values by field key: strings, or booleans.
 * @returns {{data: Object, errors: Object}} `errors` maps a field key to why its value is no good
 *   ('required', 'number', 'min', 'max', 'option'); the data is only usable when it is empty.
 */
function buildScriptFieldData(fields, values = {}) {
  const data = {};
  const errors = {};
  for (const field of fields) {
    const value = values[field.key];
    if (field.type === 'boolean') {
      // A switch is always an answer, off included.
      data[field.key] = value === true;
      continue;
    }
    const text = typeof value === 'string' ? value : value == null ? '' : String(value);
    if (text.trim() === '') {
      if (field.required) errors[field.key] = 'required';
      continue;
    }
    if (field.type === 'number') {
      const number = Number(text);
      if (!Number.isFinite(number)) errors[field.key] = 'number';
      else if (field.min !== null && number < field.min) errors[field.key] = 'min';
      else if (field.max !== null && number > field.max) errors[field.key] = 'max';
      else data[field.key] = number;
    } else if (field.type === 'select') {
      if (field.options.some((option) => option.value === text)) data[field.key] = text;
      else errors[field.key] = 'option';
    } else {
      data[field.key] = text;
    }
  }
  return { data, errors };
}

export { getScriptFields, getFieldInitialValue, buildScriptFieldData };
