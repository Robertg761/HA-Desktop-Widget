const {
  ui,
  state,
  mockElectronAPI,
  mockCallService,
  dialogs,
  sampleStates,
} = require('../helpers/ui-harness.js');

const strip = { entityIds: ['light.bedroom', 'switch.desk'], orientation: 'horizontal' };
const render = (options = {}) => ui.renderDesktopStrip(strip, { hasSnapshot: true, ...options });

test('strip tile clicks request the primary action, preserve focus and follow live readings', () => {
  state.setStates({ 'light.bedroom': { ...sampleStates['light.bedroom'], state: 'on' } });
  render();
  const [light, missing] = document.querySelectorAll('.strip-tile');
  expect(light.dataset.status).toBe('on');
  expect(missing.dataset.status).toBe('missing');
  missing.click();
  light.focus();
  light.click();
  expect(mockElectronAPI.requestDesktopPinAction).toHaveBeenCalledTimes(1);
  expect(mockElectronAPI.requestDesktopPinAction).toHaveBeenCalledWith(
    'light.bedroom',
    'strip-primary'
  );
  state.setStates({ 'light.bedroom': { ...sampleStates['light.bedroom'], state: 'off' } });
  render();
  expect(document.activeElement).toBe(light);
  expect(light.dataset.status).toBe('off');
  ui.renderDesktopStrip(
    { entityIds: [...strip.entityIds].reverse(), orientation: 'vertical' },
    { hasSnapshot: true }
  );
  expect(light.parentElement.dataset.strip).toBe('vertical');
  expect(light.previousElementSibling).toBe(missing);
});

test('unavailable, offline and reorganizing tiles cannot send actions', () => {
  state.setStates({ 'light.bedroom': { ...sampleStates['light.bedroom'], state: 'unavailable' } });
  render();
  const light = document.querySelector('.strip-tile');
  expect(light.dataset.status).toBe('unavailable');
  light.click();
  state.setStates(sampleStates);
  render({ connectionIssue: 'Offline' });
  expect(light.dataset.status).toBe('disconnected');
  light.click();
  render();
  light.parentElement.setAttribute('inert', '');
  light.click();
  expect(mockElectronAPI.requestDesktopPinAction).not.toHaveBeenCalled();
});

test('the main window asks before unlocking and cancellation sends nothing', async () => {
  const confirm = jest.spyOn(dialogs, 'showConfirm').mockResolvedValue(false);
  try {
    state.setStates({
      'lock.entry': {
        entity_id: 'lock.entry',
        state: 'locked',
        attributes: { friendly_name: 'Entry' },
      },
    });
    ui.handleDesktopPinActionRequest({ entityId: 'lock.entry', action: 'strip-primary' });
    await Promise.resolve();
    expect(confirm).toHaveBeenCalled();
    expect(mockCallService).not.toHaveBeenCalled();
  } finally {
    confirm.mockRestore();
  }
});

test('strip toggle publishes its optimistic state through the existing entity runner', async () => {
  state.setConfig({ ...state.CONFIG, desktopStrips: { 'strip:one': strip } });
  state.setStates({ 'switch.desk': { entity_id: 'switch.desk', state: 'off', attributes: {} } });
  ui.handleDesktopPinActionRequest({ entityId: 'switch.desk', action: 'strip-primary' });
  expect(mockElectronAPI.publishHaEntityUpdate).toHaveBeenCalledWith(
    expect.objectContaining({ entity_id: 'switch.desk', state: 'on' })
  );
  await Promise.resolve();
});

test('an alarm click opens its controls without sending a service call', () => {
  state.setStates({
    'alarm_control_panel.house': {
      entity_id: 'alarm_control_panel.house',
      state: 'disarmed',
      attributes: { friendly_name: 'House' },
    },
  });
  ui.handleDesktopPinActionRequest({
    entityId: 'alarm_control_panel.house',
    action: 'strip-primary',
  });
  expect(document.querySelector('.modal')?.textContent).toContain('House');
  expect(mockCallService).not.toHaveBeenCalled();
});
