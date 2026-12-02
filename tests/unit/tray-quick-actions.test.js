/**
 * @jest-environment node
 */

const { createTrayQuickActions } = require('../../src/tray-quick-actions.cjs');

const t = (key) => key;

function setup() {
  const applyPinsHidden = jest.fn();
  const applyHotkeysPaused = jest.fn();
  const onChange = jest.fn();
  const log = { info: jest.fn(), warn: jest.fn() };
  const actions = createTrayQuickActions({ applyPinsHidden, applyHotkeysPaused, onChange, log });
  const item = (label, options = { hasPins: true, hasHotkeys: true }) =>
    actions.menuItems({ t, ...options }).find((entry) => entry.label === label);
  return { actions, applyPinsHidden, applyHotkeysPaused, onChange, log, item };
}

describe('tray quick actions', () => {
  it('starts with pins shown and hotkeys working, as after every restart', () => {
    const { actions, item } = setup();
    expect(actions.arePinsHidden()).toBe(false);
    expect(actions.areHotkeysPaused()).toBe(false);
    expect(item('Hide Desktop Pins')).toMatchObject({ type: 'checkbox', checked: false });
    expect(item('Pause Hotkeys')).toMatchObject({ type: 'checkbox', checked: false });
  });

  it('hides the pins and shows them again from the same menu', () => {
    const { actions, applyPinsHidden, onChange, item } = setup();
    const hide = item('Hide Desktop Pins');
    const menuItem = { checked: true };

    hide.click(menuItem);
    expect(actions.arePinsHidden()).toBe(true);
    expect(applyPinsHidden).toHaveBeenLastCalledWith(true);
    expect(menuItem.checked).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);

    hide.click(menuItem);
    expect(actions.arePinsHidden()).toBe(false);
    expect(applyPinsHidden).toHaveBeenLastCalledWith(false);
    expect(menuItem.checked).toBe(false);
  });

  it('flips what is true now when the menu tick is stale', () => {
    const { actions, item } = setup();
    const pause = item('Pause Hotkeys');
    // Changing a hotkey in Settings paused nothing, but something else paused them since the
    // menu was built: the click resumes instead of asking for "paused" again.
    actions.setHotkeysPaused(true);
    const menuItem = { checked: true };
    pause.click(menuItem);
    expect(actions.areHotkeysPaused()).toBe(false);
    expect(menuItem.checked).toBe(false);
  });

  it('pauses and resumes the hotkeys', () => {
    const { actions, applyHotkeysPaused, item } = setup();
    item('Pause Hotkeys').click();
    expect(actions.areHotkeysPaused()).toBe(true);
    expect(applyHotkeysPaused).toHaveBeenLastCalledWith(true);
    expect(item('Pause Hotkeys').checked).toBe(true);
    item('Pause Hotkeys').click();
    expect(applyHotkeysPaused).toHaveBeenLastCalledWith(false);
  });

  it('does nothing for a switch already in the asked state', () => {
    const { actions, applyPinsHidden, applyHotkeysPaused, onChange } = setup();
    expect(actions.setPinsHidden(false)).toBe(false);
    expect(actions.setHotkeysPaused(false)).toBe(false);
    expect(applyPinsHidden).not.toHaveBeenCalled();
    expect(applyHotkeysPaused).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('greys out a switch with nothing to act on, but never one that is on', () => {
    const { actions, item } = setup();
    const none = { hasPins: false, hasHotkeys: false };
    expect(item('Hide Desktop Pins', none).enabled).toBe(false);
    expect(item('Pause Hotkeys', none).enabled).toBe(false);

    actions.setPinsHidden(true);
    actions.setHotkeysPaused(true);
    // The last pin was removed or the hotkeys cleared while hidden or paused: still untickable.
    expect(item('Hide Desktop Pins', none)).toMatchObject({ enabled: true, checked: true });
    expect(item('Pause Hotkeys', none)).toMatchObject({ enabled: true, checked: true });
  });

  it('keeps the new state and tells the menu when an effect fails', () => {
    const { actions, applyPinsHidden, onChange, log } = setup();
    applyPinsHidden.mockImplementation(() => {
      throw new Error('window gone');
    });
    expect(() => actions.setPinsHidden(true)).not.toThrow();
    expect(actions.arePinsHidden()).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith('Failed to hide desktop pins:', 'window gone');
  });

  it('logs why a switch changed', () => {
    const { actions, log } = setup();
    actions.setPinsHidden(true);
    actions.setPinsHidden(false, 'entity pinned');
    actions.setHotkeysPaused(true);
    actions.setHotkeysPaused(false, 'hotkeys changed in Settings');
    expect(log.info.mock.calls.map(([message]) => message)).toEqual([
      'Desktop pins hidden (tray)',
      'Desktop pins shown again (entity pinned)',
      'Global hotkeys paused (tray)',
      'Global hotkeys resumed (hotkeys changed in Settings)',
    ]);
  });
});
