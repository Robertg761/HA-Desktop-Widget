// Only the disconnected development profile gets these entities. Use the
// normal session change feed so editing, controls and the floor view agree.
import { t } from '../src/i18n.js';

export function installHomeDemo(state, onEntityUpdated, climate) {
  const rooms = {
    demo_room: { area_id: 'demo_room', name: t('Demo room'), floor_id: 'ground' },
    demo_kitchen: { area_id: 'demo_kitchen', name: t('Kitchen'), floor_id: 'ground' },
    demo_office: { area_id: 'demo_office', name: t('Office'), floor_id: 'upstairs' },
  };
  state.setFloors({
    ground: { floor_id: 'ground', name: t('Ground floor'), level: 0 },
    upstairs: { floor_id: 'upstairs', name: t('Upstairs'), level: 1 },
  });
  state.setAreas(rooms);
  state.setDeviceRegistry([{ id: 'demo_contact', area_id: 'demo_room' }]);
  const lamp = {
    supported_features: 8,
    supported_color_modes: ['brightness'],
    color_mode: 'brightness',
    brightness: 180,
  };
  const item = (id, name, value, attributes = {}, area = 'demo_room') => ({
    id,
    name,
    value,
    attributes,
    area,
  });
  const devices = [
    item('light.demo_room_lamp', t('Demo lamp'), 'off', lamp),
    item('sensor.demo_room_temperature', t('Demo temperature'), '21', {
      device_class: 'temperature',
      unit_of_measurement: '°C',
    }),
    item('binary_sensor.demo_door', t('Door'), 'off', { device_class: 'door' }, null),
    item('binary_sensor.demo_motion', t('Motion'), 'off', { device_class: 'motion' }),
    item('binary_sensor.demo_window', t('Window'), 'off', { device_class: 'window' }),
    item('cover.demo_blinds', t('Blinds'), 'open', {
      device_class: 'blind',
      supported_features: 15,
      current_position: 60,
    }),
    item('light.demo_kitchen', t('Kitchen light'), 'on', lamp, 'demo_kitchen'),
    item(
      'fan.demo_kitchen',
      t('Fan'),
      'off',
      { supported_features: 49, percentage: 0, percentage_step: 25 },
      'demo_kitchen'
    ),
    item('light.demo_desk', t('Desk lamp'), 'off', lamp, 'demo_office'),
    item('switch.demo_outlet', t('Outlet'), 'off', { device_class: 'outlet' }, null),
  ];
  const registry = [{ entity_id: climate.entity_id, area_id: 'demo_office', id: 'demo_climate' }];
  for (const { id, name, value, attributes, area } of devices) {
    registry.push({
      id: 'demo_' + id,
      entity_id: id,
      area_id: area,
      ...(id === 'binary_sensor.demo_door' ? { device_id: 'demo_contact' } : {}),
    });
    state.setEntityState({
      entity_id: id,
      state: value,
      attributes: { friendly_name: name, ...attributes },
    });
  }
  state.setEntityRegistry(registry);
  const power = { turn_on: {}, turn_off: {}, toggle: {} };
  state.setServices({
    ...state.SERVICES,
    light: power,
    switch: power,
    fan: { ...power, set_percentage: {} },
    cover: { open_cover: {}, close_cover: {}, stop_cover: {}, set_cover_position: {} },
  });
  function publish(id, value, attributes = {}) {
    const now = new Date().toISOString();
    const next = {
      ...state.STATES[id],
      state: value,
      last_changed: now,
      last_updated: now,
      attributes: { ...state.STATES[id].attributes, ...attributes },
    };
    state.setEntityState(next);
    onEntityUpdated(next);
  }
  function simulate() {
    const active = state.STATES['binary_sensor.demo_motion'].state !== 'on';
    for (const id of [
      'binary_sensor.demo_motion',
      'binary_sensor.demo_door',
      'binary_sensor.demo_window',
    ])
      publish(id, active ? 'on' : 'off');
    publish('sensor.demo_room_temperature', active ? '22.5' : '21');
  }
  function control(domain, service, data) {
    const id = data.entity_id;
    if (!devices.some((item) => item.id === id) || !id.startsWith(domain + '.')) return false;
    const prev = state.STATES[id];
    if (domain === 'cover') {
      if (service === 'stop_cover') return true;
      const percent =
        service === 'open_cover'
          ? 100
          : service === 'close_cover'
            ? 0
            : service === 'set_cover_position'
              ? data.position
              : undefined;
      if (!Number.isFinite(percent) || percent < 0 || percent > 100) return false;
      publish(id, percent ? 'open' : 'closed', { current_position: percent });
    } else if (
      domain === 'fan' &&
      service === 'set_percentage' &&
      Number.isFinite(data.percentage)
    ) {
      publish(id, data.percentage ? 'on' : 'off', { percentage: data.percentage });
    } else if (['switch', 'light', 'fan'].includes(domain) && Object.hasOwn(power, service)) {
      // A flash is a momentary identification command. Keep the previous
      // light state in the simulation and acknowledge the request in the UI.
      if (domain === 'light' && data.flash === 'short') return true;
      const on = service === 'turn_on' || (service === 'toggle' && prev.state !== 'on');
      const attributes =
        domain === 'fan'
          ? { percentage: on ? 50 : 0 }
          : domain === 'light' && Number.isFinite(data.brightness)
            ? { brightness: data.brightness }
            : {};
      publish(id, on ? 'on' : 'off', attributes);
    } else return false;
    return true;
  }
  return { simulate, control };
}
