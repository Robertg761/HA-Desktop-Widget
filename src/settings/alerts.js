/** Edit alert rules, schedules, thresholds and popup actions. */
import { getAlertStateSuggestions, normalizeAlertState } from '../alert-rules.js';
import { clearAlertRuleSnooze, previewAlertRule } from '../alerts.js';
import alertSnooze from '../alert-snooze.js';
import alertPopup from '../alert-popup.cjs';
import { clearFieldError, clearFieldErrors, showFieldError } from '../field-errors.js';
import state from '../state.js';
import configStore from '../config-store.js';
import log from '../logger.js';
import { openDialog, closeDialog, findFocusKey, showToast, showConfirm } from '../dialogs.js';
import * as utils from '../utils.js';
import { entityIconMarkup, lineIconMarkup, setLineIconContent } from '../entity-icons.js';
import { formatNumber, isolateLtr, t } from '../i18n.js';
import {
  compareNames,
  formatClockTime,
  formatMeasurement,
  getSensorReading,
  parseNumericState,
} from '../format.js';

// The list is rebuilt after every change, so each control says what it is for. A dialog opened
// from one hands focus back to its replacement, and a deleted row lands on the Add button.
function alertFocusKey(kind, entityId = '') {
  return entityId ? `alert-${kind}:${entityId}` : `alert-${kind}`;
}

function findAlertControl(entityId = '') {
  return (
    (entityId && findFocusKey(alertFocusKey('edit', entityId))) ||
    findFocusKey(alertFocusKey('add'))
  );
}

// A raw entity id has no space to wrap at, so a long one broke anywhere ("sensor.living_room_nor" /
// "th_wall_temperature_s"). The escaped id gets a break opportunity after each dot and underscore,
// so it wraps between its words; overflow-wrap: anywhere still breaks a part longer than the row.
function entityIdMarkup(entityId) {
  return utils.escapeHtml(entityId).replace(/[._]/g, '$&<wbr>');
}

function renderAlertsListInline() {
  try {
    const alertsList = document.getElementById('inline-alerts-list');
    if (!alertsList) return;

    alertsList.innerHTML = '';

    const alerts = state.CONFIG.entityAlerts?.alerts || {};
    // utils already imported at top

    // Show message if no alerts
    if (Object.keys(alerts).length === 0) {
      const noAlertsMsg = document.createElement('div');
      noAlertsMsg.className = 'no-alerts-message';
      noAlertsMsg.textContent = t(
        'No alerts configured yet. Click the button below to add your first alert.'
      );
      alertsList.appendChild(noAlertsMsg);
    }

    // Add existing alerts. An entity that is not in the state map (Home Assistant has not sent it
    // yet, or it was deleted or renamed) keeps its row under its id, so the alert can still be
    // edited and removed; skipping it made the alerts look lost.
    Object.keys(alerts).forEach((entityId) => {
      const entity = state.STATES[entityId];

      const alertItem = document.createElement('div');
      alertItem.className = 'alert-item';

      const alertConfig = alerts[entityId];
      // "Above 25 °C", not "Above threshold 25": the reading's unit says what the number is, and a
      // template lets a language put the number where its grammar wants it. The figure keeps its
      // left-to-right order in an Arabic sentence, which would make it "C° 25".
      const thresholdText = isolateLtr(
        formatMeasurement(Number(alertConfig.threshold), entity?.attributes?.unit_of_measurement)
      );
      let alertType = alertConfig.onNumericThreshold
        ? alertConfig.comparison === 'below'
          ? t('Below {{value}}', { value: thresholdText })
          : t('Above {{value}}', { value: thresholdText })
        : alertConfig.onStateChange
          ? t('State change')
          : t('Specific state');
      if (alertConfig.onSpecificState) {
        alertType = t('When state is {{state}}', { state: alertConfig.targetState });
      }

      alertItem.innerHTML = `
        <div class="alert-item-info">
          <span class="alert-icon">${entity ? entityIconMarkup(entity) : lineIconMarkup('bell')}</span>
          <div class="alert-details">
            <span class="alert-name">${entity ? utils.escapeHtml(utils.getEntityDisplayName(entity)) : entityIdMarkup(entityId)}</span>
            <span class="alert-type">${utils.escapeHtml(alertType)}</span>
            ${entity ? '' : `<span class="alert-missing">${utils.escapeHtml(t('Unavailable'))}</span>`}
          </div>
        </div>
        <div class="alert-actions">
          ${alertSnooze.isSnoozed(entityId) ? `<button class="btn btn-sm btn-secondary unsnooze-alert" data-entity="${utils.escapeHtmlAttribute(entityId)}" data-focus-key="${utils.escapeHtmlAttribute(alertFocusKey('unsnooze', entityId))}" title="${utils.escapeHtmlAttribute(t('Resume alerts for {{name}}', { name: entity ? utils.getEntityDisplayName(entity) : entityId }))}">${utils.escapeHtml(t('Unsnooze'))}</button>` : ''}
          <button class="btn btn-sm btn-secondary edit-alert" data-entity="${utils.escapeHtmlAttribute(entityId)}" data-focus-key="${utils.escapeHtmlAttribute(alertFocusKey('edit', entityId))}">${utils.escapeHtml(t('Edit'))}</button>
          <button class="btn btn-sm btn-danger remove-alert" data-entity="${utils.escapeHtmlAttribute(entityId)}" data-focus-key="${utils.escapeHtmlAttribute(alertFocusKey('remove', entityId))}">${utils.escapeHtml(t('Remove'))}</button>
        </div>
      `;

      // Edit and Remove repeat for every alert; the group is named for the entity they are about.
      const alertActions = alertItem.querySelector('.alert-actions');
      alertActions.setAttribute('role', 'group');
      alertActions.setAttribute('aria-label', alertItem.querySelector('.alert-name').textContent);

      alertsList.appendChild(alertItem);
    });

    // Add "Add new alert" button
    const addButton = document.createElement('button');
    addButton.className = 'btn btn-secondary btn-block add-alert-btn';
    addButton.textContent = `+ ${t('Add new alert')}`;
    addButton.dataset.focusKey = alertFocusKey('add');
    addButton.onclick = () => openAlertEntityPicker();
    addButton.style.marginTop = '10px';
    alertsList.appendChild(addButton);

    // Wire up event handlers
    alertsList.querySelectorAll('.edit-alert').forEach((btn) => {
      btn.onclick = () => openAlertConfigModal(btn.dataset.entity);
    });

    alertsList.querySelectorAll('.remove-alert').forEach((btn) => {
      btn.onclick = () => removeAlert(btn.dataset.entity);
    });

    // A snoozed rule says so here, where its rule is, and can be resumed without waiting it out.
    alertsList.querySelectorAll('.unsnooze-alert').forEach((btn) => {
      btn.onclick = () => {
        clearAlertRuleSnooze(btn.dataset.entity);
        renderAlertsListInline();
      };
    });
  } catch (error) {
    log.error('Error rendering alerts list inline:', error);
  }
}

function openAlertEntityPicker() {
  try {
    populateAlertEntityPicker();
    const modal = document.getElementById('alert-entity-picker-modal');
    if (modal) {
      openDialog(modal, {
        initialFocus: '#alert-entity-picker-search',
        focusFallback: () => findAlertControl(),
      });
    }
  } catch (error) {
    log.error('Error opening alert entity picker:', error);
  }
}

function closeAlertEntityPicker() {
  try {
    const modal = document.getElementById('alert-entity-picker-modal');
    if (modal) {
      void closeDialog(modal);
    }
  } catch (error) {
    log.error('Error closing alert entity picker:', error);
  }
}

// A home can have thousands of entities, and the picker used to build a row (with an icon) for
// every one on each open and score every row on each keystroke. It now draws the first rows of a
// ranked list, and works out the list again a moment after the typing pauses.
const ALERT_PICKER_MAX_ROWS = 100;

const ALERT_PICKER_SEARCH_DELAY_MS = 150;

function populateAlertEntityPicker() {
  try {
    const list = document.getElementById('alert-entity-picker-list');
    if (!list) return;

    // utils already imported at top
    const alerts = state.CONFIG.entityAlerts?.alerts || {};
    // The name is worked out once per entity: sorting by it asked for it at every comparison.
    const candidates = Object.values(state.STATES || {})
      .filter((e) => !e.entity_id.startsWith('sun.') && !e.entity_id.startsWith('zone.'))
      .map((entity) => ({ entity, name: utils.getEntityDisplayName(entity) }))
      .sort((a, b) => compareNames(a.name, b.name));

    list.innerHTML = '';

    if (candidates.length === 0) {
      list.innerHTML = `<div class="no-entities-message">${utils.escapeHtml(
        t("No entities available. Make sure you're connected to Home Assistant.")
      )}</div>`;
      return;
    }

    const buildRow = ({ entity, name }) => {
      const entityId = entity.entity_id;
      const hasAlert = !!alerts[entityId];

      const item = document.createElement('div');
      item.className = 'entity-item';

      item.innerHTML = `
        <div class="entity-item-main">
          <span class="entity-icon">${entityIconMarkup(entity)}</span>
          <div class="entity-item-info">
            <span class="entity-name">${utils.escapeHtml(name)}</span>
            <span class="entity-id">${utils.escapeHtml(entityId)}</span>
          </div>
        </div>
        <button class="entity-selector-btn ${hasAlert ? 'edit' : 'add'}" data-entity-id="${utils.escapeHtmlAttribute(entityId)}">
          ${utils.escapeHtml(hasAlert ? t('Edit alert') : t('Add alert'))}
        </button>
      `;

      item
        .querySelector('.entity-selector-btn')
        .setAttribute(
          'aria-label',
          hasAlert ? t('Edit alert for {{name}}', { name }) : t('Add alert for {{name}}', { name })
        );

      // Add badge if alert exists
      if (hasAlert) {
        const badge = document.createElement('span');
        badge.className = 'alert-badge';
        setLineIconContent(badge, 'bell');
        badge.title = t('Alert configured');
        item.querySelector('.entity-item-main').appendChild(badge);
      }

      item.querySelector('.entity-selector-btn').onclick = () => {
        closeAlertEntityPicker();
        openAlertConfigModal(entityId);
      };
      return item;
    };

    // The best matches first: a name score and an id score added, as the picker always did.
    const matchesFor = (query) => {
      if (!query) return candidates;
      const scored = candidates.map((candidate) => ({
        candidate,
        score:
          utils.getSearchScore(candidate.name, query) +
          utils.getSearchScore(candidate.entity.entity_id, query, { fuzzy: false }),
      }));
      return utils
        .filterSearchMatches(scored)
        .sort((a, b) => b.score - a.score)
        .map(({ candidate }) => candidate);
    };

    const renderRows = (query) => {
      const matches = matchesFor(query);
      list.replaceChildren(...matches.slice(0, ALERT_PICKER_MAX_ROWS).map(buildRow));
      // A search with no hits says so inside the list, once.
      if (!matches.length) {
        const empty = document.createElement('p');
        empty.className = 'entity-selector-empty';
        empty.setAttribute('role', 'status');
        empty.textContent = t('No matching entities found.');
        list.appendChild(empty);
      } else if (matches.length > ALERT_PICKER_MAX_ROWS) {
        const more = document.createElement('p');
        more.className = 'entity-selector-empty';
        more.setAttribute('role', 'status');
        more.textContent = t(
          'Showing the first {{shown}} of {{count}} entities. Type to narrow them.',
          {
            shown: formatNumber(ALERT_PICKER_MAX_ROWS),
            count: formatNumber(matches.length),
          }
        );
        list.appendChild(more);
      }
    };

    renderRows('');

    // Search functionality
    const searchInput = document.getElementById('alert-entity-picker-search');
    if (searchInput) {
      searchInput.oninput = null;
      searchInput.value = '';
      let searchTimer = null;
      searchInput.oninput = (e) => {
        // getSearchScore folds accents and case itself, so the query goes in as typed.
        const query = e.target.value.trim();
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => renderRows(query), ALERT_PICKER_SEARCH_DELAY_MS);
      };
    }
  } catch (error) {
    log.error('Error populating alert entity picker:', error);
  }
}

let currentAlertEntity = null;

// What the three numbers of the alert dialog mean, under each: the unit and current reading of the
// threshold (filled when the dialog opens), and what 0 does for the duration and the cooldown. The
// help sits in the field's label so it takes the field's grid cell, in a notes box that also takes
// the field's error under it; the input is named by the label's own text and described by the help.
function addAlertFieldHelp(group) {
  [
    ['alert-threshold', ''],
    ['alert-duration', 'Only notify if the condition lasts this long. 0 = immediately.'],
    ['alert-cooldown', 'Wait at least this long between notifications. 0 = no limit.'],
  ].forEach(([fieldId, helpKey]) => {
    const input = group.querySelector(`#${fieldId}`);
    const label = input?.closest('label');
    const labelText = label?.querySelector('[data-alert-label-key]');
    if (!input || !label || !labelText) return;
    labelText.id = `${fieldId}-label`;
    const help = document.createElement('span');
    help.id = `${fieldId}-help`;
    help.className = 'form-help alert-field-help';
    if (helpKey) help.dataset.alertLabelKey = helpKey;
    const notes = document.createElement('span');
    notes.className = 'alert-field-notes';
    notes.append(help);
    label.append(notes);
    input.setAttribute('aria-labelledby', labelText.id);
    input.setAttribute('aria-describedby', help.id);
  });
}

// "Currently 21.5 °C" under the threshold, so the number to type is in the unit of the reading it is
// compared with. A sensor that has no number to show leaves it empty. The reading is written as its
// tile writes it, except that a duration stays in the unit Home Assistant sends ("75 min", not
// "1 hr 15 min"), because that is the unit the threshold is typed in. Both the reading and a bare
// unit keep their left-to-right order in an Arabic sentence.
function updateAlertThresholdHelp(modal, entity) {
  const help = modal.querySelector('#alert-threshold-help');
  if (!help) return;
  const number = parseNumericState(entity?.state);
  const unit = entity?.attributes?.unit_of_measurement;
  const reading =
    number === null
      ? ''
      : (entity.attributes?.device_class !== 'duration' && getSensorReading(entity)?.text) ||
        formatMeasurement(number, unit);
  help.textContent = reading
    ? t('Currently {{value}}', { value: isolateLtr(reading) })
    : unit
      ? t('In {{unit}}', { unit: isolateLtr(unit) })
      : '';
}

function relabelAlertAdvancedOptions(root = document) {
  root.querySelectorAll('#alert-advanced-options [data-alert-label-key]').forEach((node) => {
    node.textContent = t(node.dataset.alertLabelKey);
  });
}

// The states this entity really has, so "Specific State" is picked rather than guessed. The field
// still takes anything: a state that is not listed (a zone name) is a legitimate target.
function populateAlertStateSuggestions(entity) {
  const list = document.getElementById('target-state-options');
  if (!list) return;
  list.replaceChildren(
    ...getAlertStateSuggestions(entity).map((suggestion) => new Option(suggestion, suggestion))
  );
}

const {
  DEFAULT_ALERT_POPUP_SECONDS,
  isAlertPopupActionDomain,
  normalizeAlertPopupConfig,
  suggestAlertPopupActions,
  suggestAlertPopupCamera,
} = alertPopup;

// The pop-up card's part of the alert dialog: a switch, and under it the camera, the two buttons
// and how long the card stays. Built once with the rest of the advanced options.
function addAlertPopupFields(group, addField) {
  const row = document.createElement('div');
  row.className = 'alert-switch-row alert-popup-switch-row';
  const text = document.createElement('div');
  text.className = 'alert-switch-text';
  const label = document.createElement('label');
  label.htmlFor = 'alert-popup-enabled';
  const labelText = document.createElement('span');
  labelText.dataset.alertLabelKey = 'Show a pop-up card';
  label.append(labelText);
  const help = document.createElement('div');
  help.id = 'alert-popup-enabled-help';
  help.className = 'form-help';
  help.dataset.alertLabelKey =
    'Opens a small card on your screen with a live camera view and buttons, instead of a system notification.';
  text.append(label, help);
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.id = 'alert-popup-enabled';
  toggle.setAttribute('aria-describedby', help.id);
  row.append(text, toggle);
  group.append(row);

  const options = document.createElement('div');
  options.id = 'alert-popup-options';
  options.className = 'alert-popup-options';
  group.append(options);
  // addField appends to the group; the card's fields go in their own box under the switch.
  [
    addField('alert-popup-camera', 'Camera', 'select'),
    addField('alert-popup-action-1', 'First button', 'select'),
    addField('alert-popup-action-2', 'Second button', 'select'),
    addField('alert-popup-seconds', 'Stays on screen for', 'select', [
      ['15', '15 seconds'],
      ['30', '30 seconds'],
      ['60', '1 minute'],
      ['120', '2 minutes'],
      ['0', 'Until closed'],
    ]),
  ].forEach((input) => options.append(input.closest('label')));
}

// Fills a pop-up entity select: nothing first, then each entity by name. A saved choice that Home
// Assistant does not list now stays as a choice under its id, so opening the dialog does not lose it.
function populateAlertPopupEntitySelect(select, entities, selected, emptyKey) {
  const choices = entities
    .map((entity) => ({ value: entity.entity_id, name: utils.getEntityDisplayName(entity) }))
    .sort((a, b) => compareNames(a.name, b.name));
  if (selected && !choices.some((choice) => choice.value === selected)) {
    choices.push({ value: selected, name: selected });
  }
  select.replaceChildren(
    new Option(t(emptyKey), ''),
    ...choices.map((choice) => new Option(choice.name, choice.value))
  );
  select.value = selected || '';
}

// What the dialog shows for a rule's card: its saved settings, or for a rule without a card yet,
// a start that fits the entity (its own button, what is at the same place, and its camera).
function fillAlertPopupFields(modal, entityId, alertConfig) {
  const saved = normalizeAlertPopupConfig(alertConfig?.popup);
  const entities = Object.values(state.STATES || {});
  const popup = saved || {
    enabled: false,
    camera: suggestAlertPopupCamera(entityId, state.STATES),
    actions: suggestAlertPopupActions(entityId, state.STATES),
    seconds: DEFAULT_ALERT_POPUP_SECONDS,
  };
  modal.querySelector('#alert-popup-enabled').checked = popup.enabled;
  populateAlertPopupEntitySelect(
    modal.querySelector('#alert-popup-camera'),
    entities.filter((entity) => entity.entity_id.startsWith('camera.')),
    popup.camera,
    'No camera'
  );
  const actionEntities = entities.filter((entity) =>
    isAlertPopupActionDomain(entity.entity_id.split('.')[0])
  );
  ['#alert-popup-action-1', '#alert-popup-action-2'].forEach((id, index) => {
    populateAlertPopupEntitySelect(
      modal.querySelector(id),
      actionEntities,
      popup.actions[index] || '',
      'No button'
    );
  });
  modal.querySelector('#alert-popup-seconds').value = String(popup.seconds);
  const sync = () => {
    modal.querySelector('#alert-popup-options').hidden =
      !modal.querySelector('#alert-popup-enabled').checked;
  };
  modal.querySelector('#alert-popup-enabled').onchange = sync;
  sync();
}

// The card's settings as the dialog has them, or undefined for a rule that never had a card and
// still does not: such a rule is saved as it was before cards existed.
function readAlertPopupFields(modal, previous) {
  const enabled = modal.querySelector('#alert-popup-enabled').checked;
  if (!enabled && !previous) return undefined;
  return normalizeAlertPopupConfig({
    enabled,
    camera: modal.querySelector('#alert-popup-camera').value,
    actions: ['#alert-popup-action-1', '#alert-popup-action-2']
      .map((id) => modal.querySelector(id).value)
      .filter(Boolean),
    seconds: Number(modal.querySelector('#alert-popup-seconds').value),
  });
}

const ALERT_TIME_STEP_MINUTES = 15;

// Quiet hours are picked from a list of times written in the Time format setting and the app's
// language. A native time field follows the browser's own locale instead, so a German dialog
// showed "10:00 PM". The stored value stays "HH:MM"; a value off the 15-minute grid (set by an
// older version) is kept as an extra choice rather than silently rounded.
function populateAlertTimeOptions(select, value) {
  const times = [];
  for (let minutes = 0; minutes < 24 * 60; minutes += ALERT_TIME_STEP_MINUTES) {
    times.push(minutes);
  }
  const match = /^(\d{2}):(\d{2})$/.exec(value || '');
  const selected = match ? Number(match[1]) * 60 + Number(match[2]) : null;
  if (selected !== null && !times.includes(selected)) {
    times.push(selected);
    times.sort((a, b) => a - b);
  }
  select.replaceChildren(
    ...times.map((minutes) => {
      const hours = Math.floor(minutes / 60);
      const rest = minutes % 60;
      const pad = (number) => String(number).padStart(2, '0');
      return new Option(
        formatClockTime(new Date(1970, 0, 1, hours, rest)),
        `${pad(hours)}:${pad(rest)}`
      );
    })
  );
  select.value = match ? value : '';
}

function openAlertConfigModal(entityId) {
  try {
    if (!entityId) {
      log.error('openAlertConfigModal requires entityId');
      return;
    }

    const modal = document.getElementById('alert-config-modal');
    if (!modal) return;

    currentAlertEntity = entityId;

    const stateChangeRadio = modal.querySelector('input[value="state-change"]');
    const specificStateRadio = modal.querySelector('input[value="specific-state"]');
    const specificStateGroup = document.getElementById('specific-state-group');
    const targetStateInput = document.getElementById('target-state-input');
    const title = document.getElementById('alert-config-title');

    const alertConfig = state.CONFIG.entityAlerts?.alerts[entityId];
    if (!modal.querySelector('#alert-advanced-options')) {
      const group = document.createElement('div');
      group.id = 'alert-advanced-options';
      group.className = 'alert-advanced-options form-group';
      const addField = (id, labelText, type, options = []) => {
        const label = document.createElement('label');
        // The group is built once and reused, so the English keys stay on the nodes and
        // relabelAlertAdvancedOptions() translates them each time the dialog opens.
        const text = document.createElement('span');
        text.dataset.alertLabelKey = labelText;
        label.append(text);
        if (type === 'checkbox') label.className = 'workflow-checkbox';
        const input = document.createElement(
          type === 'select' || type === 'time' ? 'select' : 'input'
        );
        input.id = id;
        if (type !== 'checkbox') input.className = 'form-control';
        if (type === 'select')
          options.forEach(([value, key]) => {
            const option = new Option(key, value);
            option.dataset.alertLabelKey = key;
            input.add(option);
          });
        // A time field is a select that populateAlertTimeOptions fills each time the dialog opens.
        else if (type !== 'time') input.type = type;
        if (type === 'number') {
          input.min = '0';
          input.max = '86400';
          input.step = '1';
        }
        label.append(input);
        group.append(label);
        return input;
      };
      addField('alert-condition', 'Condition', 'select', [
        ['state-change', 'State change'],
        ['specific-state', 'Specific state'],
        ['above', 'Above threshold'],
        ['below', 'Below threshold'],
      ]);
      const threshold = addField('alert-threshold', 'Threshold', 'number');
      threshold.removeAttribute('min');
      threshold.removeAttribute('max');
      threshold.step = 'any';
      group.insertBefore(specificStateGroup, threshold.parentElement);
      addField('alert-duration', 'Condition duration in seconds', 'number');
      addField('alert-cooldown', 'Notification cooldown in seconds', 'number');
      // A State Change rule tells about an entity going offline unless this is off. The help
      // names the built-in wait and limit (UNAVAILABLE_GRACE_MS and UNAVAILABLE_NOTIFY_INTERVAL_MS
      // in alert-rules.js) so a flapping device's silence is not a surprise.
      const unavailableRow = document.createElement('div');
      unavailableRow.className = 'alert-switch-row';
      const unavailableText = document.createElement('div');
      unavailableText.className = 'alert-switch-text';
      const unavailableLabel = document.createElement('label');
      unavailableLabel.htmlFor = 'alert-notify-unavailable';
      const unavailableLabelText = document.createElement('span');
      unavailableLabelText.dataset.alertLabelKey = 'Notify when unavailable or unknown';
      unavailableLabel.append(unavailableLabelText);
      const unavailableHelp = document.createElement('div');
      unavailableHelp.id = 'alert-notify-unavailable-help';
      unavailableHelp.className = 'form-help';
      unavailableHelp.dataset.alertLabelKey =
        'Waits 30 seconds first, and tells you at most once every 15 minutes per device.';
      unavailableText.append(unavailableLabel, unavailableHelp);
      const unavailableSwitch = document.createElement('input');
      unavailableSwitch.type = 'checkbox';
      unavailableSwitch.id = 'alert-notify-unavailable';
      unavailableSwitch.setAttribute('aria-describedby', unavailableHelp.id);
      unavailableRow.append(unavailableText, unavailableSwitch);
      group.append(unavailableRow);
      addField('alert-quiet-enabled', 'Enable quiet hours', 'checkbox');
      addField('alert-quiet-start', 'Quiet hours start, local time', 'time');
      addField('alert-quiet-end', 'Quiet hours end, local time', 'time');
      addAlertPopupFields(group, addField);
      addAlertFieldHelp(group);
      modal.querySelector('.modal-body').append(group);
    }
    relabelAlertAdvancedOptions(modal);
    // The dialog is reused, so an error left from the last alert would sit on this one's fields.
    clearFieldErrors(modal);
    modal.querySelector('.alert-type-options').parentElement.hidden = true;
    const condition = modal.querySelector('#alert-condition');
    condition.value = alertConfig?.onNumericThreshold
      ? alertConfig.comparison || 'above'
      : alertConfig?.onSpecificState
        ? 'specific-state'
        : 'state-change';
    targetStateInput.value = alertConfig?.targetState || '';
    populateAlertStateSuggestions(state.STATES[entityId]);
    modal.querySelector('#alert-threshold').value = alertConfig?.threshold ?? '';
    updateAlertThresholdHelp(modal, state.STATES[entityId]);
    modal.querySelector('#alert-duration').value = alertConfig?.durationSeconds || 0;
    modal.querySelector('#alert-cooldown').value = alertConfig?.cooldownSeconds || 0;
    // On unless the rule says otherwise, which is also how a rule saved before the switch reads.
    modal.querySelector('#alert-notify-unavailable').checked =
      alertConfig?.notifyOnUnavailable !== false;
    modal.querySelector('#alert-quiet-enabled').checked = !!alertConfig?.quietHours?.enabled;
    populateAlertTimeOptions(
      modal.querySelector('#alert-quiet-start'),
      alertConfig?.quietHours?.start || '22:00'
    );
    populateAlertTimeOptions(
      modal.querySelector('#alert-quiet-end'),
      alertConfig?.quietHours?.end || '07:00'
    );
    fillAlertPopupFields(modal, entityId, alertConfig);
    const syncCondition = () => {
      stateChangeRadio.checked = condition.value === 'state-change';
      specificStateRadio.checked = condition.value === 'specific-state';
      specificStateGroup.style.display = specificStateRadio.checked ? 'block' : 'none';
      const thresholdField = modal.querySelector('#alert-threshold');
      thresholdField.parentElement.hidden = !['above', 'below'].includes(condition.value);
      // A field that leaves with its condition takes its error with it.
      if (!specificStateRadio.checked) clearFieldError(targetStateInput);
      if (thresholdField.parentElement.hidden) clearFieldError(thresholdField);
      // Only a State Change rule tells about an entity going offline unasked. A rule for the state
      // "unavailable" is that request itself, and a threshold rule ignores a missing reading.
      modal.querySelector('.alert-switch-row').hidden = condition.value !== 'state-change';
    };
    condition.onchange = syncCondition;
    const quietEnabled = modal.querySelector('#alert-quiet-enabled');
    const syncQuietHours = () => {
      ['#alert-quiet-start', '#alert-quiet-end'].forEach((id) => {
        modal.querySelector(id).disabled = !quietEnabled.checked;
      });
      if (!quietEnabled.checked) clearFieldError(modal.querySelector('#alert-quiet-end'));
    };
    quietEnabled.onchange = syncQuietHours;
    // Changing either end of quiet hours can answer the error, which sits on the end.
    modal.querySelector('#alert-quiet-start').onchange = () =>
      clearFieldError(modal.querySelector('#alert-quiet-end'));
    const entity = state.STATES[entityId];
    if (title)
      title.textContent = t('Configure alert – {{name}}', {
        name: entity ? utils.getEntityDisplayName(entity) : entityId,
      });

    // The hidden legacy radios are kept in sync by the condition select so the save path
    // can keep reading them.
    syncCondition();
    syncQuietHours();
    openDialog(modal, {
      initialFocus: '#alert-condition',
      focusFallback: () => findAlertControl(entityId),
      // Enter in a single-line field saves the alert, as it does in the confirmation dialog.
      onEnter: (event) => {
        if (event.target.matches?.('input')) void saveAlert();
      },
      dismiss: closeAlertConfigModal,
    });
  } catch (error) {
    log.error('Error opening alert config modal:', error);
  }
}

function closeAlertConfigModal() {
  try {
    const modal = document.getElementById('alert-config-modal');
    if (modal) {
      currentAlertEntity = null;
      void closeDialog(modal);
    }
  } catch (error) {
    log.error('Error closing alert config modal:', error);
  }
}

async function saveAlert() {
  try {
    if (!currentAlertEntity) return;

    const modal = document.getElementById('alert-config-modal');
    const stateChangeRadio = modal.querySelector('input[value="state-change"]');
    const specificStateRadio = modal.querySelector('input[value="specific-state"]');
    const targetStateInput = document.getElementById('target-state-input');

    const alertConfig = {
      onStateChange: stateChangeRadio?.checked || false,
      onSpecificState: specificStateRadio?.checked || false,
      // Saved the way Home Assistant spells it ("Not home" becomes not_home), which is also how
      // the alert list then reads and what the rule compares against.
      targetState: normalizeAlertState(targetStateInput?.value),
    };
    const condition = modal.querySelector('#alert-condition')?.value;
    alertConfig.onNumericThreshold = ['above', 'below'].includes(condition);
    alertConfig.comparison = condition === 'below' ? 'below' : 'above';
    // Every field that is wrong says so under itself, and the first takes the focus. A toast was
    // gone in seconds, belonged to no field and covered the quiet hours at the bottom of the dialog.
    const problems = [];
    if (alertConfig.onSpecificState && !alertConfig.targetState) {
      problems.push([targetStateInput, t('Enter a target state.')]);
    }
    const threshold = modal.querySelector('#alert-threshold');
    if (
      alertConfig.onNumericThreshold &&
      (!threshold.value.trim() || !Number.isFinite(Number(threshold.value)))
    ) {
      problems.push([threshold, t('Enter a valid numeric threshold.')]);
    }
    alertConfig.threshold = alertConfig.onNumericThreshold ? Number(threshold.value) : null;
    for (const [field, id] of [
      ['durationSeconds', 'alert-duration'],
      ['cooldownSeconds', 'alert-cooldown'],
    ]) {
      const input = modal.querySelector(`#${id}`);
      const seconds = input.value.trim() === '' ? 0 : Number(input.value);
      if (!Number.isInteger(seconds) || seconds < 0 || seconds > 86400) {
        problems.push([input, t('Enter a whole number of seconds from 0 to 86400.')]);
      }
      alertConfig[field] = seconds;
    }
    if (alertConfig.onStateChange) {
      alertConfig.notifyOnUnavailable = modal.querySelector('#alert-notify-unavailable').checked;
    }
    const quietEnd = modal.querySelector('#alert-quiet-end');
    alertConfig.quietHours = {
      enabled: modal.querySelector('#alert-quiet-enabled').checked,
      start: modal.querySelector('#alert-quiet-start').value,
      end: quietEnd.value,
    };
    if (
      alertConfig.quietHours.enabled &&
      (!alertConfig.quietHours.start ||
        !alertConfig.quietHours.end ||
        alertConfig.quietHours.start === alertConfig.quietHours.end)
    ) {
      problems.push([quietEnd, t('Choose different start and end times for quiet hours.')]);
    }
    const popup = readAlertPopupFields(
      modal,
      state.CONFIG.entityAlerts?.alerts?.[currentAlertEntity]?.popup
    );
    if (popup) alertConfig.popup = popup;
    if (problems.length) {
      clearFieldErrors(modal);
      problems.forEach(([field, message], index) =>
        showFieldError(field, message, {
          focus: index === 0,
          // Under the field's help, in its own cell. Quiet hours' error is about the start and the
          // end together and runs under both; the target state's goes under its group.
          anchor: modal.querySelector(`#${field.id}-help`) || field.closest('label'),
        })
      );
      return;
    }
    await configStore.update((config) => {
      config.entityAlerts = config.entityAlerts || { enabled: false, alerts: {} };
      config.entityAlerts.alerts[currentAlertEntity] = alertConfig;
    });

    closeAlertConfigModal();
    renderAlertsListInline();

    // showToast already imported at top
    showToast(t('Alert saved successfully'), 'success', 2000);
  } catch (error) {
    log.error('Error saving alert:', error);
    // showToast already imported at top
    showToast(t('Error saving alert'), 'error', 2000);
  }
}

function testAlert() {
  try {
    if (!currentAlertEntity) return;
    const modal = document.getElementById('alert-config-modal');
    if (!modal) return;
    const stateChangeRadio = modal.querySelector('input[value="state-change"]');
    const specificStateRadio = modal.querySelector('input[value="specific-state"]');
    const targetStateInput = document.getElementById('target-state-input');
    const condition = modal.querySelector('#alert-condition')?.value;
    const thresholdInput = modal.querySelector('#alert-threshold');
    const draft = {
      onStateChange: stateChangeRadio?.checked || false,
      onSpecificState: specificStateRadio?.checked || false,
      targetState: normalizeAlertState(targetStateInput?.value),
      onNumericThreshold: ['above', 'below'].includes(condition),
      comparison: condition === 'below' ? 'below' : 'above',
      threshold:
        ['above', 'below'].includes(condition) && thresholdInput?.value?.trim()
          ? Number(thresholdInput.value)
          : null,
    };
    const popup = readAlertPopupFields(
      modal,
      state.CONFIG.entityAlerts?.alerts?.[currentAlertEntity]?.popup
    );
    if (popup) draft.popup = popup;
    previewAlertRule(currentAlertEntity, draft);
  } catch (error) {
    log.error('Error previewing alert:', error);
    showToast(t('Error previewing alert'), 'error', 2000);
  }
}

async function removeAlert(entityId) {
  try {
    const entity = state.STATES[entityId];
    // utils already imported at top
    // showToast, showConfirm, utils already imported at top
    const entityName = entity ? utils.getEntityDisplayName(entity) : entityId;

    const confirmed = await showConfirm(
      t('Remove alert'),
      t('Remove alert for “{{name}}”?', { name: entityName }),
      {
        confirmText: t('Remove'),
        confirmClass: 'btn-danger',
        // The Remove button is gone once the row is, so focus goes to the Add button instead.
        focusFallback: () => findAlertControl(),
      }
    );

    if (!confirmed) return;

    if (state.CONFIG.entityAlerts?.alerts[entityId]) {
      await configStore.update((config) => {
        delete config.entityAlerts.alerts[entityId];
      });
      renderAlertsListInline();

      showToast(t('Alert removed'), 'success', 2000);
    }
  } catch (error) {
    log.error('Error removing alert:', error);
    // showToast already imported at top
    showToast(t('Error removing alert'), 'error', 2000);
  }
}

export {
  renderAlertsListInline,
  openAlertEntityPicker,
  closeAlertEntityPicker,
  relabelAlertAdvancedOptions,
  openAlertConfigModal,
  closeAlertConfigModal,
  saveAlert,
  testAlert,
};
