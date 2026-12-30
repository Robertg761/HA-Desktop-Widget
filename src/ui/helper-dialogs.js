/** Render input helpers, script fields and alarm panel actions. */
import state from '../state.js';
import { getScriptFields, getFieldInitialValue, buildScriptFieldData } from '../script-fields.js';
import {
  getHelperActions,
  getHelperServiceData,
  getHelperFieldKind,
  getHelperDateTimeParts,
} from '../helper-controls.js';
import * as utils from '../utils.js';
import websocket from '../websocket.js';
import {
  deviceSession,
  hasLiveServices,
  hasLiveState,
  subscribeDeviceConnection,
} from '../device-connection.js';
import * as dialogs from '../dialogs.js';
import { formatNumber, t } from '../i18n.js';
import {
  describeEntity,
  getEntityDomain,
  runEntityAction,
  isEntityAvailable,
  handleServiceError,
} from './entities.js';
import {
  followDeviceDialog,
  getDialogEntity,
  trackDeviceCommands,
  createEntityDetailModal,
} from './dialogs.js';
import { attachEntityTimelineHeaderButton } from './timeline.js';
import { triggerActivationFeedback } from './navigation.js';

// An input_select's options are the user's own words ("Movie night"), so they are shown as written.
// One that is also a state Home Assistant names ("home", "not_home") takes that name in the user's
// language, as the readout does.
function getHelperOptionLabel(option) {
  const key = String(option).trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(utils.HA_STATE_NAMES || {}, key)
    ? utils.getLocalizedStateName(option)
    : option;
}

function showHelperControls(entity) {
  let unsubscribe = null;
  let closed = false;
  const commands = trackDeviceCommands();
  const modal = createEntityDetailModal({
    className: 'helper-controls-modal',
    title: utils.getEntityDisplayName(entity),
    entity,
    onClose: () => {
      closed = true;
      unsubscribe?.();
    },
  });
  const body = modal.querySelector('.modal-body');
  const domain = getEntityDomain(entity.entity_id);
  const live = () => state.STATES?.[entity.entity_id];
  const form = document.createElement('form');
  const readout = document.createElement('p');
  readout.className = 'modal-lead helper-controls-readout';
  readout.setAttribute('role', 'status');
  body.append(readout, form);
  let input = null;
  let timeInput = null;
  let rangeHint = null;
  const fieldKind = getHelperFieldKind(entity);
  if (domain !== 'vacuum') {
    const group = document.createElement('div');
    group.className = 'form-group';
    input = document.createElement(fieldKind === 'select' ? 'select' : 'input');
    input.id = `helper-controls-${entity.entity_id}`;
    input.className = 'form-control';
    // The dialog's title is the entity's name already, so the field is named without repeating it
    // above itself.
    input.setAttribute('aria-label', utils.getEntityDisplayName(entity));
    if (input.tagName === 'INPUT') {
      input.type =
        fieldKind === 'text'
          ? 'text'
          : fieldKind === 'datetime'
            ? 'date'
            : fieldKind === 'number'
              ? 'number'
              : fieldKind;
    }
    if (fieldKind === 'text') input.autocomplete = 'off';
    group.append(input);
    if (fieldKind === 'datetime') {
      // One field each for the date and the time, side by side.
      timeInput = document.createElement('input');
      timeInput.type = 'time';
      timeInput.id = `${input.id}-time`;
      timeInput.className = 'form-control';
      timeInput.setAttribute(
        'aria-label',
        t('{{name}} time', { name: utils.getEntityDisplayName(entity) })
      );
      input.setAttribute(
        'aria-label',
        t('{{name}} date', { name: utils.getEntityDisplayName(entity) })
      );
      group.classList.add('helper-datetime-group');
      group.append(timeInput);
    }
    if (fieldKind === 'number' || fieldKind === 'text') {
      rangeHint = document.createElement('div');
      rangeHint.className = 'form-help';
      rangeHint.id = `${input.id}-range`;
      rangeHint.hidden = true;
      input.setAttribute('aria-describedby', rangeHint.id);
      group.append(rangeHint);
    }
    form.append(group);
  }
  // The actions sit in a footer, like the other dialogs', which is also where a toast docks.
  const actions = document.createElement('div');
  actions.className = 'modal-footer entity-detail-actions';
  modal.querySelector('.modal-content')?.append(actions);
  const refresh = () => {
    const current = live();
    const available = isEntityAvailable(current);
    const writable = available && hasLiveState(entity.entity_id) && hasLiveServices();
    readout.textContent = available
      ? utils.getEntityDisplayState(current)
      : t('Entity is unavailable');
    // A number with a unit says it with the unit, which the field cannot: the shared state
    // formatter gives the value its step's decimals and its unit.
    const unit = current?.attributes?.unit_of_measurement;
    if (input) {
      input.disabled = !writable || commands.pending;
      if (timeInput) timeInput.disabled = !writable || commands.pending;
      if (input.tagName === 'SELECT') {
        const options = current?.attributes?.options || [];
        const selected = document.activeElement === input ? input.value : current?.state;
        input.replaceChildren(
          ...options.map((value) => new Option(getHelperOptionLabel(value), value))
        );
        input.value = options.includes(selected) ? selected : current?.state || '';
      } else if (fieldKind === 'text') {
        const attributes = current?.attributes || {};
        // A password-mode text is typed hidden, like the alarm code.
        input.type = attributes.mode === 'password' ? 'password' : 'text';
        for (const [attr, property] of [
          ['min', 'minlength'],
          ['max', 'maxlength'],
        ]) {
          const length = Number(attributes[attr]);
          if (
            attributes[attr] != null &&
            Number.isInteger(length) &&
            length >= 0 &&
            (attr === 'min' || length > 0)
          )
            input.setAttribute(property, String(length));
          else input.removeAttribute(property);
        }
        if (typeof attributes.pattern === 'string' && attributes.pattern)
          input.setAttribute('pattern', attributes.pattern);
        else input.removeAttribute('pattern');
        if (document.activeElement !== input)
          input.value = ['unknown', 'unavailable'].includes(current?.state)
            ? ''
            : (current?.state ?? '');
        const min = Number(attributes.min);
        const max = Number(attributes.max);
        const hasBounds =
          attributes.min != null &&
          attributes.max != null &&
          Number.isFinite(min) &&
          Number.isFinite(max) &&
          max > 0;
        rangeHint.hidden = !hasBounds;
        rangeHint.textContent = hasBounds
          ? t('{{min}} to {{max}} characters', { min: formatNumber(min), max: formatNumber(max) })
          : '';
      } else if (fieldKind !== 'number') {
        // A date, a time, or both: each field shows its part of what the entity holds.
        const parts = getHelperDateTimeParts(current);
        if (document.activeElement !== input)
          input.value = fieldKind === 'time' ? parts.time : parts.date;
        if (timeInput && document.activeElement !== timeInput) timeInput.value = parts.time;
        if (fieldKind === 'time' || timeInput) {
          // Seconds are shown when the entity holds them.
          const target = timeInput || input;
          target.step = /^\d{2}:\d{2}:\d{2}$/.test(parts.time) ? '1' : '60';
        }
      } else {
        for (const attr of ['min', 'max', 'step']) {
          const value = current?.attributes?.[attr];
          if (value != null) input.setAttribute(attr, String(value));
          else input.removeAttribute(attr);
        }
        if (!input.hasAttribute('step')) input.step = 'any';
        if (document.activeElement !== input)
          input.value = Number.isFinite(Number(current?.state)) ? current.state : '';
        // What a number may be, so "Invalid value" is never the first the person hears of it.
        const min = Number(current?.attributes?.min);
        const max = Number(current?.attributes?.max);
        const hasRange =
          current?.attributes?.min != null &&
          current?.attributes?.max != null &&
          Number.isFinite(min) &&
          Number.isFinite(max);
        rangeHint.hidden = !hasRange;
        rangeHint.textContent = hasRange
          ? t('Range {{min}} to {{max}}, step {{step}}', {
              min: formatNumber(min),
              max: formatNumber(max),
              step: formatNumber(Number(current.attributes.step) || 1),
            })
          : '';
      }
    }
    const supported = getHelperActions(current || entity, state.SERVICES);
    if (input && !supported.length) {
      input.disabled = true;
      if (timeInput) timeInput.disabled = true;
    }
    const focusedService = actions.contains(document.activeElement)
      ? document.activeElement.dataset.service
      : null;
    actions.replaceChildren();
    supported.forEach((action, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      // The first action is the dialog's main one; a vacuum's others sit beside it, quieter.
      button.className = index === 0 ? 'btn btn-primary' : 'btn btn-secondary';
      button.dataset.service = action.service;
      button.textContent = t(action.label);
      button.disabled = !writable || commands.pending;
      button.onclick = () => void run(action.service);
      actions.append(button);
    });
    if (focusedService && !commands.pending)
      actions.querySelector(`[data-service="${focusedService}"]`)?.focus();
    if (!supported.length && available) readout.textContent = t('No controls available');
    // The field says the value already, so the readout is spoken (it is a status region) but not
    // drawn a second time: unless it adds the unit, or something the field cannot say.
    readout.classList.toggle(
      'sr-only',
      !!input && available && supported.length > 0 && !(input.tagName === 'INPUT' && unit)
    );
  };
  const run = async (service) => {
    const current = live();
    if (
      closed ||
      commands.pending ||
      !hasLiveState(entity.entity_id) ||
      !hasLiveServices() ||
      !isEntityAvailable(current) ||
      !getHelperActions(current, state.SERVICES).some((action) => action.service === service)
    )
      return;
    const value = timeInput ? { date: input.value, time: timeInput.value } : input?.value;
    const data = getHelperServiceData(current, value);
    const invalidField = [input, timeInput].find((field) => field && !field.checkValidity());
    if (!data || invalidField) {
      // The field says why (too high, not a step it allows), where a toast could only say no.
      (invalidField || input)?.focus();
      if (invalidField) invalidField.reportValidity();
      else dialogs.showToast(t('Invalid value'), 'error');
      return;
    }
    const started = deviceSession();
    const finish = commands.begin();
    const focusedInput = document.activeElement === input;
    const focusedAction = actions.contains(document.activeElement)
      ? document.activeElement.dataset.service
      : null;
    refresh();
    try {
      await websocket.callService(domain, service, data);
      if (!closed && started === deviceSession()) dialogs.showToast(t('Command sent'), 'success');
    } catch (error) {
      // Names the cause Home Assistant gave, where there is one, and stays up long enough to read.
      if (!closed) handleServiceError(error, utils.getEntityDisplayName(entity), started);
    } finally {
      if (finish() && !closed) {
        refresh();
        if (focusedInput && !input.disabled) input.focus();
        else if (focusedAction)
          actions.querySelector(`[data-service="${focusedAction}"]:not(:disabled)`)?.focus();
      }
    }
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const action = getHelperActions(live() || entity, state.SERVICES)[0];
    if (action) void run(action.service);
  };
  unsubscribe = followDeviceDialog(
    modal,
    entity,
    () => {
      if (!closed) refresh();
    },
    { services: true }
  );
  refresh();
}

// The form a script with fields opens: one input per field, and Run calls the script with them.
function showScriptFieldsForm(entity, fields) {
  const objectId = entity.entity_id.split('.')[1];
  let closed = false;
  const commands = trackDeviceCommands();
  let unsubscribe;
  const modal = createEntityDetailModal({
    className: 'script-fields-modal',
    title: utils.getEntityDisplayName(entity),
    onClose: () => {
      closed = true;
      unsubscribe?.();
    },
  });
  const form = document.createElement('form');
  form.noValidate = true;
  const controls = new Map();
  const errorEls = new Map();
  fields.forEach((field, index) => {
    const group = document.createElement('div');
    group.className = 'form-group';
    const id = `script-field-${index}`;
    const labelText = field.label + (field.unit ? ` (${field.unit})` : '');
    let control;
    if (field.type === 'boolean') {
      group.classList.add('script-field-boolean');
      control = document.createElement('input');
      control.type = 'checkbox';
      control.checked = getFieldInitialValue(field) === true;
    } else if (field.type === 'select') {
      control = document.createElement('select');
      control.className = 'form-control';
      // An optional select starts on no choice; a required one must be picked.
      control.append(new Option('', ''));
      field.options.forEach(({ value, label }) => control.append(new Option(label, value)));
      control.value = getFieldInitialValue(field);
    } else if (field.type === 'number') {
      control = document.createElement('input');
      control.type = 'number';
      control.className = 'form-control';
      control.step = field.step !== null ? String(field.step) : 'any';
      if (field.min !== null) control.min = String(field.min);
      if (field.max !== null) control.max = String(field.max);
      control.value = getFieldInitialValue(field);
    } else {
      control = document.createElement(field.multiline ? 'textarea' : 'input');
      if (!field.multiline) control.type = field.secret ? 'password' : 'text';
      control.className = 'form-control';
      control.autocomplete = 'off';
      control.value = getFieldInitialValue(field);
    }
    control.id = id;
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = field.required ? `${labelText} *` : labelText;
    const hint = document.createElement('div');
    hint.className = 'form-help';
    hint.id = `${id}-help`;
    hint.textContent = field.description;
    hint.hidden = !field.description;
    const error = document.createElement('div');
    error.className = 'form-error';
    error.id = `${id}-error`;
    error.setAttribute('role', 'alert');
    error.hidden = true;
    control.setAttribute('aria-describedby', `${hint.id} ${error.id}`);
    if (field.required) control.setAttribute('aria-required', 'true');
    if (field.type === 'boolean') group.append(control, label, hint, error);
    else group.append(label, control, hint, error);
    controls.set(field.key, control);
    errorEls.set(field.key, { error, control });
    form.append(group);
  });
  const actions = document.createElement('div');
  actions.className = 'entity-detail-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn btn-secondary btn-neutral';
  cancel.textContent = t('Cancel');
  cancel.addEventListener('click', () => modal.querySelector('.close-btn').click());
  const run = document.createElement('button');
  run.type = 'submit';
  run.className = 'btn btn-primary';
  run.textContent = t('Run');
  actions.append(cancel, run);
  form.append(actions);
  modal.querySelector('.modal-body').append(form);
  const refresh = () => {
    const live = state.STATES?.[entity.entity_id];
    const enabled =
      hasLiveState(entity.entity_id) &&
      hasLiveServices() &&
      isEntityAvailable(live) &&
      JSON.stringify(getScriptFields(state.SERVICES, entity.entity_id)) === JSON.stringify(fields);
    run.disabled = commands.pending || !enabled;
    for (const control of controls.values()) control.disabled = !enabled;
  };
  unsubscribe = followDeviceDialog(modal, entity, refresh, { services: true });
  refresh();
  const errorText = (field, reason) => {
    if (reason === 'required') return t('This field is required');
    if (reason === 'min') return t('Must be at least {{min}}', { min: formatNumber(field.min) });
    if (reason === 'max') return t('Must be at most {{max}}', { max: formatNumber(field.max) });
    return t('Invalid value');
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (commands.pending || closed || run.disabled) return;
    const values = {};
    fields.forEach((field) => {
      const control = controls.get(field.key);
      values[field.key] = field.type === 'boolean' ? control.checked : control.value;
    });
    const { data, errors } = buildScriptFieldData(fields, values);
    let firstInvalid = null;
    fields.forEach((field) => {
      const { error, control } = errorEls.get(field.key);
      const reason = errors[field.key];
      error.hidden = !reason;
      error.textContent = reason ? errorText(field, reason) : '';
      control.setAttribute('aria-invalid', reason ? 'true' : 'false');
      if (reason && !firstInvalid) firstInvalid = control;
    });
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }
    const started = deviceSession();
    const finish = commands.begin();
    run.disabled = true;
    try {
      // A script is also a service named for it, which takes its fields as they are.
      await websocket.callService('script', objectId, data);
      if (started !== deviceSession()) return;
      triggerActivationFeedback(entity.entity_id);
      dialogs.showToast(t('Command sent'), 'success');
      if (!closed) modal.querySelector('.close-btn').click();
    } catch (error) {
      if (!closed) handleServiceError(error, utils.getEntityDisplayName(entity), started);
    } finally {
      if (finish() && !closed) refresh();
    }
  };
  controls.values().next().value?.focus();
}

/**
 * Ask for an alarm panel's code in a small dialog; resolves with the code, or null when dismissed.
 * @param {Object} entity - The alarm panel.
 * @param {Object} [options]
 * @param {string} [options.title] - What the dialog is for ("Disarm Home alarm"); the panel's name by default.
 * @param {string} [options.submitLabel] - The submit button's word ("Disarm"); "Apply" by default.
 */
function requestAlarmCode(entity, { title, submitLabel } = {}) {
  return new Promise((resolve) => {
    if (!hasLiveState(entity.entity_id)) return resolve(null);
    let code = null;
    let input = null;
    let unsubscribe;
    const modal = createEntityDetailModal({
      className: 'alarm-code-modal',
      title: title || utils.getEntityDisplayName(entity),
      onClose: () => {
        unsubscribe?.();
        if (input) input.value = '';
        resolve(code);
      },
    });
    const form = document.createElement('form');
    const group = document.createElement('div');
    group.className = 'form-group';
    const label = document.createElement('label');
    label.textContent = t('Alarm code');
    label.htmlFor = 'alarm-code-input';
    input = document.createElement('input');
    input.id = label.htmlFor;
    input.className = 'form-control';
    input.type = 'password';
    input.required = true;
    input.maxLength = 128;
    input.autocomplete = 'off';
    if (entity.attributes?.code_format === 'number') {
      input.inputMode = 'numeric';
      input.pattern = '[0-9]+';
    }
    group.append(label, input);
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'btn btn-primary';
    submit.textContent = submitLabel || t('Apply');
    // A way out that says so, beside the one that does the thing; the dialog's X is the same close.
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn-secondary btn-neutral';
    cancel.textContent = t('Cancel');
    cancel.addEventListener('click', () => modal.querySelector('.close-btn').click());
    const actions = document.createElement('div');
    actions.className = 'entity-detail-actions';
    actions.append(cancel, submit);
    form.append(group, actions);
    modal.querySelector('.modal-body').append(form);
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!input.checkValidity()) {
        input.reportValidity();
        return;
      }
      code = input.value;
      modal.querySelector('.close-btn').click();
    };
    // The focus trap installs after this and would otherwise start on the close button.
    input.dataset.initialFocus = '';
    // A code is for this attempt only. A fresh connection needs a fresh command.
    unsubscribe = subscribeDeviceConnection(() => {
      if (!hasLiveState(entity.entity_id)) modal.querySelector('.close-btn').click();
    });
  });
}

const ALARM_ACTION_LABELS = Object.freeze({
  alarm_arm_home: 'Arm home',
  alarm_arm_away: 'Arm away',
  alarm_arm_night: 'Arm night',
  alarm_arm_vacation: 'Arm vacation',
  alarm_arm_custom_bypass: 'Arm with bypass',
  alarm_disarm: 'Disarm',
});

function alarmCommandNeedsCode(entity, command) {
  if (!entity?.attributes?.code_format) return false;
  if (command === 'alarm_disarm') return true;
  return entity.attributes.code_arm_required !== false;
}

/**
 * Interactive control modal for an `alarm_control_panel` entity: displays live status, an inline
 * code input when required by the panel, and the panel's supported arm/disarm actions.
 */
function showAlarmPanelControls(entity) {
  let unsubscribe = null;
  let codeInput = null;
  const modal = createEntityDetailModal({
    className: 'alarm-panel-modal',
    title: utils.getEntityDisplayName(entity),
    entity,
    onClose: () => {
      unsubscribe?.();
      if (codeInput) codeInput.value = '';
    },
  });
  attachEntityTimelineHeaderButton(modal, entity);
  const body = modal.querySelector('.modal-body');
  const statusEl = document.createElement('p');
  statusEl.className = 'alarm-panel-status';
  const codeGroup = document.createElement('div');
  codeGroup.className = 'form-group';
  const codeLabel = document.createElement('label');
  codeLabel.htmlFor = 'alarm-panel-code-input';
  codeLabel.textContent = t('Alarm code');
  codeInput = document.createElement('input');
  codeInput.id = codeLabel.htmlFor;
  codeInput.className = 'form-control';
  codeInput.type = 'password';
  codeInput.maxLength = 128;
  codeInput.autocomplete = 'off';
  codeGroup.append(codeLabel, codeInput);

  const actionsEl = document.createElement('div');
  actionsEl.className = 'alarm-panel-actions';
  body.append(statusEl, codeGroup, actionsEl);

  const renderPanel = (current) => {
    const live = getDialogEntity(current, entity);
    const desc = describeEntity(live, { services: state.SERVICES || {} });
    const writable = desc.available && hasLiveState(live.entity_id) && hasLiveServices();
    codeInput.disabled = !writable;
    if (!writable) codeInput.value = '';
    statusEl.textContent = `${t('Status')}: ${utils.getEntityDisplayState(live)}`;
    const hasCodeFormat = !!live.attributes?.code_format;
    codeGroup.hidden = !hasCodeFormat;
    if (live.attributes?.code_format === 'number') {
      codeInput.inputMode = 'numeric';
      codeInput.pattern = '[0-9]+';
    } else {
      codeInput.removeAttribute('inputMode');
      codeInput.removeAttribute('pattern');
    }

    actionsEl.replaceChildren();
    if (!desc.available) {
      const note = document.createElement('span');
      note.className = 'control-capability-note';
      note.textContent = t('Unavailable');
      actionsEl.append(note);
      return;
    }

    desc.commands.forEach((command) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.disabled = !writable;
      btn.className = command === 'alarm_disarm' ? 'btn btn-primary' : 'btn btn-secondary';
      btn.textContent = t(ALARM_ACTION_LABELS[command] || command);
      btn.addEventListener('click', async () => {
        const latest = state.STATES?.[entity.entity_id] || live;
        const needsCode = alarmCommandNeedsCode(latest, command);
        const enteredCode = codeInput.value;
        if (needsCode) {
          codeInput.required = true;
          if (!enteredCode || !codeInput.checkValidity()) {
            codeInput.reportValidity();
            codeInput.focus();
            return;
          }
        } else {
          codeInput.required = false;
        }
        btn.disabled = true;
        try {
          const outcome = await runEntityAction(
            latest,
            command,
            needsCode ? enteredCode : undefined
          );
          codeInput.value = '';
          if (outcome?.ok) modal.querySelector('.close-btn')?.click();
        } finally {
          if (btn.isConnected) btn.disabled = !hasLiveState(entity.entity_id) || !hasLiveServices();
        }
      });
      actionsEl.append(btn);
    });
  };

  renderPanel(state.STATES?.[entity.entity_id] || entity);
  unsubscribe = followDeviceDialog(modal, entity, renderPanel, { services: true });
}

export { showHelperControls, showScriptFieldsForm, requestAlarmCode, showAlarmPanelControls };
