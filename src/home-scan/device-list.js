import { t, formatNumber } from '../i18n.js';
import { normalizeSearchText } from '../format.js';
import { el, field, action, heading, note } from './controls.js';

export function categoryChoice() {
  const select = el('select');
  for (const [value, label] of [
    ['all', t('All devices')],
    ['lights', t('Lights')],
    ['sensors', t('Sensors')],
    ['openings', t('Openings')],
  ])
    select.add(new Option(label, value));
  return select;
}
export function matchesDevice(device, term, kind = 'all') {
  if (kind === 'lights' && device.domain !== 'light') return false;
  if (kind === 'sensors' && !['sensor', 'binary_sensor'].includes(device.domain)) return false;
  if (kind === 'openings' && !['door', 'window', 'blind'].includes(device.kind)) return false;
  return (
    !term ||
    normalizeSearchText([device.name, device.deviceName, device.id].join(' ')).includes(
      normalizeSearchText(term)
    )
  );
}
export function searchControls(refresh) {
  const query = el('input'),
    category = categoryChoice();
  query.type = 'search';
  query.placeholder = t('Search devices');
  query.oninput = category.onchange = refresh;
  const element = el(
    'div',
    'hs-fields',
    field(t('Search devices'), query),
    field(t('Filter'), category)
  );
  return {
    element,
    matches: (d) => matchesDevice(d, query.value.trim(), category.value),
    active: () => !!query.value.trim() || category.value !== 'all',
    reset() {
      query.value = '';
      category.value = 'all';
    },
  };
}

export function deviceGroups(list) {
  const grouped = new Map();
  for (const device of list) {
    const key =
      device.deviceId && !device.unconfirmed ? 'device:' + device.deviceId : 'entity:' + device.id;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(device);
  }
  return [...grouped.values()];
}

export function groupedRows(list, row, expanded, searching = false) {
  return deviceGroups(list).map((group) => {
    if (group.length === 1) return row(group[0]);
    const { deviceId, deviceName, name } = group[0];
    const summary = el(
      'summary',
      '',
      deviceName || name,
      ' · ',
      t('{{count}} entities', { count: formatNumber(group.length) })
    );
    const details = el(
      'details',
      'hs-details hs-physical',
      summary,
      el('div', 'hs-stack', ...group.map(row))
    );
    details.open = searching || expanded.has(deviceId);
    details.ontoggle = () => {
      if (!details.isConnected || searching) return;
      if (details.open) expanded.add(deviceId);
      else expanded.delete(deviceId);
    };
    return details;
  });
}

// A cluster is a chooser, never a shortcut to the first entity's action.
export function clusterChooser(element, devices, select) {
  const close = () => {
    element.replaceChildren();
    element.hidden = true;
  };
  close();
  return {
    close,
    open(ids) {
      const rows = devices().filter((d) => ids.includes(d.id));
      if (!rows.length) return;
      element.hidden = false;
      const buttons = rows.map((device) =>
        action(
          device.name + ' · ' + device.value,
          () => {
            close();
            select(device);
          },
          device.icon,
          'hs-compact'
        )
      );
      element.replaceChildren(
        el(
          'div',
          'hs-row',
          heading(t('Choose a device')),
          action(t('Back'), close, '', 'hs-compact')
        ),
        ...buttons
      );
      for (const [i, button] of buttons.entries()) button.append(note(rows[i].id));
      buttons[0].focus();
    },
  };
}
