// The real dialog stack, tiles and keyboard handlers, with Home Assistant replaced by the harness.
const {
  blurFocusedControlsOnDisable,
  dialogs,
  mockCallService,
  state,
  ui,
} = require('../helpers/ui-harness.js');
const { initializeCommandPalette, closeCommandPalette } = require('../../src/command-palette.js');
const { createFirstRunWizard } = require('../../src/first-run-wizard.js');

function press(key, options = {}) {
  const target = document.activeElement;
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event);
  // jsdom does not generate a button's native click for Enter.
  if (key === 'Enter' && !event.defaultPrevented && target.matches('button')) target.click();
  return event;
}

// Start exactly where opening the dialog left the keyboard, before a single forward Tab.
function checkTabLoop(first, last) {
  expect(first).toBeTruthy();
  expect(last).toBeTruthy();
  for (let pass = 0; pass < 2; pass += 1) {
    expect(press('Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    expect(press('Tab').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  document.body.innerHTML = `
    <header class="widget-header">
      <button id="settings-btn">Settings</button><button id="close-btn">Hide</button>
    </header>
    <main class="widget-content"><div id="quick-controls"></div></main>`;
});

afterEach(() => {
  ui.closeAllEntityDetailDialogs();
  document.body.classList.remove('first-run-active');
  document.querySelectorAll('[aria-modal="true"]').forEach((modal) => {
    dialogs.releaseFocusTrap(modal, { restoreFocus: false });
  });
  jest.clearAllTimers();
  jest.useRealTimers();
});

const coffee = { entity_id: 'switch.coffee_maker', state: 'off', attributes: {} };
const lamp = { entity_id: 'light.desk', state: 'on', attributes: { brightness: 128 } };
const tile = (id) => document.querySelector(`#quick-controls [data-entity-id="${id}"]`);

function openFromControls(device) {
  const ids = [coffee.entity_id, device.entity_id];
  state.setConfig({
    ...state.CONFIG,
    favoriteEntities: ids,
    activeTabId: 'main',
    customTabs: [{ id: 'main', name: 'Home', entityIds: ids }],
  });
  state.setStates({ [coffee.entity_id]: coffee, [device.entity_id]: device });
  ui.renderActiveTab();
  const opener = tile(device.entity_id).querySelector('.tile-details-button');
  opener.focus();
  press('Enter');
  jest.advanceTimersByTime(0);
  return opener;
}

it.each([
  lamp,
  { entity_id: 'climate.hall', state: 'heat', attributes: { temperature: 21 } },
  { entity_id: 'fan.desk', state: 'on', attributes: { percentage: 50 } },
  { entity_id: 'cover.window', state: 'open', attributes: { supported_features: 15 } },
  { entity_id: 'media_player.den', state: 'playing', attributes: { supported_features: 1 } },
])('keeps Tab inside $entity_id from its safe heading and returns to Controls', (device) => {
  const opener = openFromControls(device);
  const modal = document.querySelector('.modal');
  const heading = modal.querySelector('.modal-header h2');
  expect(document.activeElement).toBe(heading);
  expect(heading.tabIndex).toBe(-1);
  press('Enter');
  checkTabLoop(
    modal.querySelector('.modal-header button'),
    modal.querySelector('.modal-footer button:last-child')
  );
  expect(mockCallService).not.toHaveBeenCalled();
  press('Escape');
  jest.advanceTimersByTime(0);
  expect(document.activeElement).toBe(opener);
  expect(opener.closest('[inert]')).toBeNull();
});

it('two reverse Tabs and Enter from Desk lamp cannot turn on Coffee maker', () => {
  const opener = openFromControls(lamp);
  const covered = tile(coffee.entity_id);
  const power = document.getElementById('turn-off-btn');
  const close = document.getElementById('brightness-cancel');
  // jsdom has no native Tab traversal. These are the preceding stops in document order
  // without the trap, and the two adjacent footer buttons once it wraps.
  if (!press('Tab', { shiftKey: true }).defaultPrevented) opener.focus();
  const previous = document.activeElement === power ? close : covered;
  if (!press('Tab', { shiftKey: true }).defaultPrevented) previous.focus();
  const target = document.activeElement;
  press('Enter');
  expect(mockCallService).not.toHaveBeenCalled();
  expect(target).toBe(close);
  expect(document.activeElement).toBe(opener);
  // Check that the switch really is operable once the dialog has gone.
  covered.focus();
  press('Enter');
  expect(mockCallService).toHaveBeenCalledWith('switch', 'turn_on', {
    entity_id: coffee.entity_id,
  });
});

it('keeps a disconnected lamp modal until the new snapshot rebuilds its controls and tile', () => {
  const restore = blurFocusedControlsOnDisable();
  try {
    const opener = openFromControls(lamp);
    const original = document.querySelector('.brightness-modal');
    document.getElementById('brightness-slider').focus();
    state.setStates({ [coffee.entity_id]: coffee });
    expect(document.activeElement).toBe(document.body);
    expect(document.getElementById('turn-off-btn').disabled).toBe(true);
    expect(press('Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(document.getElementById('brightness-cancel'));

    // A stale key already headed for the grid must not activate the covered switch either.
    for (const key of ['Enter', ' ']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      tile(coffee.entity_id).dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(mockCallService).not.toHaveBeenCalled();

    // After reconnect the light is on/off only. The new dialog inherits its opener, and the
    // page underneath is also redrawn from the new snapshot.
    state.setStates({ [coffee.entity_id]: coffee, [lamp.entity_id]: { ...lamp, attributes: {} } });
    ui.renderActiveTab();
    jest.advanceTimersByTime(0);
    expect(original.isConnected).toBe(false);
    expect(opener.isConnected).toBe(false);
    expect(document.activeElement).toBe(document.getElementById('brightness-cancel'));
    expect(tile(coffee.entity_id).closest('[inert]')).not.toBeNull();
    press('Escape');
    expect(document.activeElement).toBe(tile(lamp.entity_id).querySelector('.tile-details-button'));
    expect(mockCallService).not.toHaveBeenCalled();
  } finally {
    restore();
  }
});

it('keeps the window buttons clickable but out of Tab on all three first-run steps', () => {
  const putWindowAway = jest.fn();
  const wizard = createFirstRunWizard({
    getConfig: () => ({ homeAssistant: {} }),
    hasDashboardEntities: () => false,
    putWindowAway,
  });
  const hide = document.getElementById('close-btn');
  const onHide = jest.fn();
  hide.addEventListener('click', onHide);
  wizard.sync();
  const overlay = document.getElementById('first-run-onboarding');
  const next = overlay.querySelector('.first-run-actions .btn-primary');
  expect(document.activeElement).toBe(overlay.querySelector('h2'));
  checkTabLoop(overlay.querySelector('.first-run-actions button'), next);
  next.click();
  const url = document.getElementById('first-run-ha-url');
  expect(document.activeElement).toBe(url);
  checkTabLoop(url, next);
  url.value = 'ha.local:8123';
  next.click();
  expect(document.activeElement).toBe(overlay.querySelector('h2'));
  checkTabLoop(overlay.querySelector('a[href]'), next);
  expect(onHide).not.toHaveBeenCalled();
  expect(hide.closest('[inert]')).toBeNull();
  hide.focus();
  expect(overlay.contains(document.activeElement)).toBe(true);
  hide.click();
  expect(onHide).toHaveBeenCalledTimes(1);
  press('Escape');
  expect(putWindowAway).toHaveBeenCalledTimes(1);
  expect(wizard.visible).toBe(true);
  wizard.sync({ blocked: true });
});

it('cycles inside the command palette over Settings and unwinds one layer per Escape', () => {
  const opener = document.getElementById('settings-btn');
  const settings = document.createElement('div');
  settings.className = 'modal';
  settings.innerHTML = '<input id="settings-search"><button>Save</button>';
  document.body.appendChild(settings);
  opener.focus();
  dialogs.openDialog(settings);
  jest.advanceTimersByTime(0);
  const search = settings.querySelector('input');
  expect(document.activeElement).toBe(search);
  initializeCommandPalette();
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = jest.fn();
  try {
    expect(press('k', { ctrlKey: true }).defaultPrevented).toBe(true);
    jest.advanceTimersToNextFrame();
    const input = document.querySelector('.command-palette-input');
    expect(document.activeElement).toBe(input);
    expect(settings.hasAttribute('inert')).toBe(true);
    checkTabLoop(input, document.querySelector('.command-palette-close'));
    press('Escape');
    expect(settings.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(search);
    expect(document.querySelector('.widget-content').hasAttribute('inert')).toBe(true);
    press('Escape');
    expect(document.activeElement).toBe(opener);
    expect(document.querySelector('.widget-content').hasAttribute('inert')).toBe(false);
  } finally {
    HTMLElement.prototype.scrollIntoView = scroll;
    closeCommandPalette();
  }
});
