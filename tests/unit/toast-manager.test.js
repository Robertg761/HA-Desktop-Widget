/**
 * @jest-environment jsdom
 */

// One manager owns the toast stack: what stays and for how long, what is announced, what the stack
// keeps clear of, and what happens when there are too many or the same one twice.

const { createMockElectronAPI } = require('../mocks/electron.js');

window.electronAPI = createMockElectronAPI();
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  configurable: true,
  value: jest.fn().mockImplementation((query) => ({ matches: false, media: query })),
});

const dialogs = require('../../src/dialogs.js');

const container = () => document.getElementById('toast-container');
const toasts = () => [...container().querySelectorAll('.toast')];
const messages = () => toasts().map((toast) => toast.querySelector('.toast-message').textContent);
const setRect = (element, rect) => {
  element.getClientRects = () => [{}];
  element.getBoundingClientRect = () => ({ left: 0, right: 100, ...rect });
};

beforeEach(() => {
  document.body.className = '';
  document.body.innerHTML = '<div id="toast-container" role="status"></div>';
  jest.useFakeTimers();
  // The exit animation is skipped under NODE_ENV=test; the timers are what these tests are about.
  dialogs.__forceAnimatedModalTransitions(false);
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

describe('what stays on screen, and for how long', () => {
  it('lets a success or an info toast go after its timeout', () => {
    dialogs.showToast('Saved', 'success', 2000);
    dialogs.showToast('FYI', 'info', 3000);

    jest.advanceTimersByTime(2100);
    expect(messages()).toEqual(['FYI']);
    jest.advanceTimersByTime(1000);
    expect(messages()).toEqual([]);
  });

  it('keeps an error until it is dismissed, whatever timeout the caller gave', () => {
    const toast = dialogs.showToast('Failed to toggle Bed Light', 'error', 2000);

    jest.advanceTimersByTime(10 * 60 * 1000);

    expect(toast.isConnected).toBe(true);
  });

  it('lets an error in a pin window go after a reading time, as a 168px pin cannot hold it', () => {
    document.body.classList.add('desktop-pin-mode');
    const toast = dialogs.showToast('Failed to toggle Bed Light', 'error', 2000);

    // The same floor as a warning, so the sentence can be read first.
    jest.advanceTimersByTime(5900);
    expect(toast.isConnected).toBe(true);
    jest.advanceTimersByTime(200 + 300);
    expect(toast.isConnected).toBe(false);
  });

  it('still holds a pin error while it is under the pointer, then resumes its clock', () => {
    document.body.classList.add('desktop-pin-mode');
    const toast = dialogs.showToast('Could not run command', 'error', 2000);

    toast.dispatchEvent(new Event('pointerenter'));
    jest.advanceTimersByTime(60 * 1000);
    expect(toast.isConnected).toBe(true);

    toast.dispatchEvent(new Event('pointerleave'));
    jest.advanceTimersByTime(5900);
    expect(toast.isConnected).toBe(true);
    jest.advanceTimersByTime(200 + 300);
    expect(toast.isConnected).toBe(false);
  });

  it('refreshes the clock of a repeated pin error instead of stacking it', () => {
    document.body.classList.add('desktop-pin-mode');
    const first = dialogs.showToast('Failed to toggle Bed Light', 'error', 2000);
    jest.advanceTimersByTime(4000);
    const again = dialogs.showToast('Failed to toggle Bed Light', 'error', 2000);

    expect(again).toBe(first);
    jest.advanceTimersByTime(4000);
    expect(first.isConnected).toBe(true);
    jest.advanceTimersByTime(2100 + 300);
    expect(first.isConnected).toBe(false);
  });

  it('keeps a warning long enough to read, in proportion to its length', () => {
    dialogs.showToast('Short', 'warning', 1000);
    const long = 'x'.repeat(300);
    dialogs.showToast(long, 'warning', 1000);

    jest.advanceTimersByTime(5900);
    expect(messages()).toHaveLength(2);
    jest.advanceTimersByTime(200);
    // The short one is gone after the 6 s floor; the long one needs 1.5 s plus 55 ms a character.
    expect(messages()).toEqual([long]);
    jest.advanceTimersByTime(1500 + 55 * 300);
    expect(messages()).toEqual([]);
  });

  it('treats an unknown type as information', () => {
    const toast = dialogs.showToast('Hello', 'surprise', 1000);

    expect(toast.className).toBe('toast info');
  });
});

describe('what is announced', () => {
  it('raises errors and warnings as alerts, and leaves the rest to the polite container', () => {
    // Three at a time is all the stack holds.
    dialogs.showToast('Broken', 'error');
    dialogs.showToast('Careful', 'warning');
    dialogs.showToast('Done', 'success');
    expect(toasts().map((toast) => toast.getAttribute('role'))).toEqual(['alert', 'alert', null]);

    dialogs.dismissToast(toasts()[0]);
    dialogs.dismissToast(toasts()[0]);
    jest.advanceTimersByTime(300);
    dialogs.showToast('FYI', 'info');
    expect(toasts().map((toast) => toast.getAttribute('role'))).toEqual([null, null]);
    expect(container().getAttribute('role')).toBe('status');
  });

  it('draws the status icon from the line icon set, aria-hidden', () => {
    const icon = (type) => {
      document.body.innerHTML = '<div id="toast-container" role="status"></div>';
      return dialogs.showToast(`A ${type}`, type).querySelector('.toast-icon');
    };

    const icons = ['success', 'error', 'warning', 'info'].map(icon);

    expect(icons.map((node) => node.querySelector('svg').dataset.icon)).toEqual([
      'circle-check',
      'circle-x',
      'triangle-alert',
      'info',
    ]);
    icons.forEach((node) => expect(node.getAttribute('aria-hidden')).toBe('true'));
  });
});

describe('dismissing', () => {
  // A screen reader that reached a focusable toast by Tab heard only its text: a box with no role
  // says nothing about being something to press. The close button is the stop instead, and says
  // which message it closes.
  it('reaches an error or warning by Tab through its close button, named for its message', () => {
    const error = dialogs.showToast('Broken', 'error');
    const warning = dialogs.showToast('Careful', 'warning');

    [error, warning].forEach((toast) => {
      const close = toast.querySelector('.toast-close');
      expect(close.tagName).toBe('BUTTON');
      expect(close.tabIndex).toBe(0);
      expect(close.getAttribute('aria-label')).toBe('Close');
      const description = document.getElementById(close.getAttribute('aria-describedby'));
      expect(description).toBe(toast.querySelector('.toast-message'));
      // The toast around it is not a second stop, and still interrupts as an alert.
      expect(toast.hasAttribute('tabindex')).toBe(false);
      expect(toast.getAttribute('role')).toBe('alert');
    });

    error.querySelector('.toast-close').click();
    jest.advanceTimersByTime(300);
    expect(error.isConnected).toBe(false);
  });

  it('keeps a success or an info toast out of the Tab order, with nothing to press', () => {
    const info = dialogs.showToast('FYI', 'info');
    const success = dialogs.showToast('Saved', 'success');

    [info, success].forEach((toast) => {
      expect(toast.hasAttribute('tabindex')).toBe(false);
      expect(toast.querySelector('button')).toBeNull();
    });
  });

  it('is dismissed by Escape with focus on its close button', () => {
    const toast = dialogs.showToast('Broken', 'error');
    const close = toast.querySelector('.toast-close');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

    close.dispatchEvent(escape);
    jest.advanceTimersByTime(300);

    expect(escape.defaultPrevented).toBe(true);
    expect(toast.isConnected).toBe(false);
  });

  it('leaves Enter and Space to the close button, which presses itself', () => {
    const toast = dialogs.showToast('Broken', 'error');
    const close = toast.querySelector('.toast-close');

    ['Enter', ' '].forEach((key) => {
      const keydown = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      close.dispatchEvent(keydown);
      // Taking the key here would cancel the button's own click.
      expect(keydown.defaultPrevented).toBe(false);
    });
    expect(toast.isConnected).toBe(true);
  });

  it('hands focus back to where it was when the focused toast goes', () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="work">Work</button>');
    const work = document.getElementById('work');
    work.focus();
    const toast = dialogs.showToast('Broken', 'error');
    const close = toast.querySelector('.toast-close');

    // Tab to the toast's button (focus comes from the control the user was on), then dismiss it.
    close.dispatchEvent(new FocusEvent('focusin', { bubbles: true, relatedTarget: work }));
    close.focus();
    dialogs.dismissToast(toast);

    expect(document.activeElement).toBe(work);
  });

  it('is dismissed newest first by Escape when no dialog is open, but not while typing', () => {
    document.body.insertAdjacentHTML('beforeend', '<input id="field">');
    dialogs.showToast('older', 'error');
    dialogs.showToast('newer', 'error');
    const escape = (target) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event;
    };

    escape(document.getElementById('field'));
    expect(messages()).toEqual(['older', 'newer']);

    expect(escape(document.body).defaultPrevented).toBe(true);
    jest.advanceTimersByTime(300);
    expect(messages()).toEqual(['older']);
  });

  it('leaves Escape to Reorganize mode while it is on, whichever handler comes first on the page', () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="quick-controls"></div>');
    const quickControls = document.getElementById('quick-controls');
    // The first toast of a session installs the manager's Escape handler, so the mode's own
    // handler, added when it starts, comes after it: the order in which the manager used to win.
    const notice = dialogs.showToast('Reorganize mode on', 'info', 4500, { passive: true });
    const error = dialogs.showToast('Could not save', 'error');
    const endMode = jest.fn((event) => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      quickControls.classList.remove('reorganize-mode');
    });
    quickControls.classList.add('reorganize-mode');
    document.addEventListener('keydown', endMode);
    const escape = () => {
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(event);
      return event;
    };

    try {
      escape();
      jest.advanceTimersByTime(300);
      // One press ended the mode, and neither toast went.
      expect(endMode).toHaveBeenCalledTimes(1);
      expect(quickControls.classList.contains('reorganize-mode')).toBe(false);
      expect(notice.isConnected && error.isConnected).toBe(true);

      // With the mode over, the same key sends the newest toast away again.
      escape();
      jest.advanceTimersByTime(300);
      expect(error.isConnected).toBe(false);
      expect(notice.isConnected).toBe(true);
    } finally {
      document.removeEventListener('keydown', endMode);
    }
  });

  it('leaves Escape to an open dialog, which closes before any toast does', () => {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = '<div class="modal-content"><button id="in">in</button></div>';
    document.body.appendChild(modal);
    const dismiss = jest.fn();
    dialogs.openDialog(modal, { dismiss });
    dialogs.showToast('stays', 'error');

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    );

    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(messages()).toEqual(['stays']);
  });

  it('can take down every toast a caller tagged, and none of the others', () => {
    dialogs.showToast('offline', 'error', 1000, { source: 'connection' });
    dialogs.showToast('keyring', 'warning', 1000, { source: 'startup-warning' });
    dialogs.showToast('still offline', 'error', 1000, { source: 'connection' });

    dialogs.dismissToasts('connection');
    jest.advanceTimersByTime(300);

    expect(messages()).toEqual(['keyring']);
  });
});

describe('errors while editing Settings', () => {
  const html = require('fs').readFileSync(
    require('path').resolve(__dirname, '../../index.html'),
    'utf8'
  );
  let settings, field;
  const escape = (target = document.activeElement, init = {}) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  };
  const openSettings = () => {
    dialogs.openDialog(settings, { initialFocus: field });
    jest.advanceTimersByTime(0);
    field.value = 'http://draft.local';
    field.setSelectionRange(7, 12);
  };

  beforeEach(() => {
    document.body.innerHTML = html;
    settings = document.getElementById('settings-modal');
    field = document.getElementById('ha-fallback-url');
  });

  afterEach(() => {
    dialogs.releaseFocusTrap(settings, { restoreFocus: false });
  });

  it('keeps the live error and its Dismiss button inside Settings without taking focus', () => {
    openSettings();
    field.scrollIntoView = jest.fn();
    const toast = dialogs.showToast('Could not run command', 'error', 100);
    jest.advanceTimersByTime(60_000);

    expect(document.activeElement).toBe(field);
    expect(field.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(settings.contains(container())).toBe(true);
    expect(container().getAttribute('role')).toBe('status');
    expect(container().getAttribute('aria-atomic')).toBe('false');
    expect(toast.getAttribute('role')).toBe('alert');
    const close = toast.querySelector('.toast-close');
    expect(close.tabIndex).toBe(0);
    expect(close.getAttribute('aria-label')).toBe('Dismiss');
    expect(document.getElementById(close.getAttribute('aria-describedby'))).toBe(
      toast.querySelector('.toast-message')
    );
    close.focus();
    close.click();
    expect(toast.isConnected).toBe(false);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('http://draft.local');
    expect([field.selectionStart, field.selectionEnd]).toEqual([7, 12]);
  });

  it('lets the top layer answer Escape even if focus is still on an older Dismiss button', () => {
    openSettings();
    const first = dialogs.showToast('First error', 'error');
    const close = first.querySelector('.toast-close');
    close.focus();
    dialogs.showToast('Second error', 'error');
    const confirm = document.getElementById('confirm-modal');
    dialogs.openDialog(confirm, { initialFocus: false });
    escape();
    expect(confirm.classList.contains('hidden')).toBe(true);
    expect(document.activeElement).toBe(close);
    escape(close, { isComposing: true });
    expect(messages()).toEqual(['First error', 'Second error']);
    escape();
    expect(messages()).toEqual(['Second error']);
    expect(document.activeElement).toBe(field);
    expect(settings.classList.contains('hidden')).toBe(false);
  });

  it('shows child dialog feedback above Settings and brings it back with the same stack', async () => {
    openSettings();
    const stack = container();
    const older = dialogs.showToast('Existing error', 'error');
    const child = document.getElementById('alert-config-modal');
    dialogs.openDialog(child);
    jest.advanceTimersByTime(0);
    const preview = dialogs.showToast('Test alert', 'info');
    const error = dialogs.showToast('Could not save alert', 'error');
    expect(stack.parentElement).toBe(document.body);
    expect(stack.closest('[inert]')).toBeNull();
    expect(older.classList.contains('hidden')).toBe(true);
    expect(preview.classList.contains('hidden')).toBe(false);
    expect(error.classList.contains('hidden')).toBe(false);
    expect(stack.contains(preview)).toBe(true);
    expect(stack.contains(error)).toBe(true);

    await dialogs.closeDialog(child);
    expect(settings.contains(stack)).toBe(true);
    expect(stack.contains(older)).toBe(true);
    expect(older.classList.contains('hidden')).toBe(false);
    expect(error.querySelector('.toast-close').getAttribute('aria-label')).toBe('Dismiss');
    expect(document.activeElement).toBe(field);
    escape();
    expect(error.isConnected).toBe(false);
    expect(older.isConnected).toBe(true);
  });

  it('keeps a focused navigation tab in view as errors shorten the rail', () => {
    openSettings();
    const tab = document.getElementById('settings-tab-advanced');
    tab.focus();
    tab.scrollIntoView = jest.fn();
    dialogs.showToast('Could not run command', 'error');
    expect(document.activeElement).toBe(tab);
    expect(tab.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
  });

  it('keeps focus in Settings when the control before Dismiss has gone', () => {
    openSettings();
    const toast = dialogs.showToast('Failed', 'error');
    toast.querySelector('.toast-close').focus();
    field.remove();
    escape();
    expect(document.activeElement).toBe(document.getElementById('settings-tab-general'));
  });

  it('keeps a dismissed error out of the Tab order during its exit animation', () => {
    openSettings();
    dialogs.__forceAnimatedModalTransitions(true);
    const toast = dialogs.showToast('Failed', 'error');
    escape();
    expect(toast.isConnected).toBe(true);
    expect(toast.inert).toBe(true);
    jest.advanceTimersByTime(300);
    expect(toast.isConnected).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it('dismisses the newest error first without closing Settings or touching the draft', () => {
    openSettings();
    dialogs.showToast('Older', 'error');
    dialogs.showToast('Newer', 'error');
    dialogs.showToast('Saved', 'success');

    expect(escape().defaultPrevented).toBe(true);
    expect(messages()).toEqual(['Older', 'Saved']);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('http://draft.local');
    expect([field.selectionStart, field.selectionEnd]).toEqual([7, 12]);
    field.blur();
    escape();
    expect(messages()).toEqual(['Saved']);
    expect(dialogs.hasOpenDialog()).toBe(true);
    escape(document.body, { repeat: true });
    expect(dialogs.hasOpenDialog()).toBe(true);
    escape();
    expect(dialogs.hasOpenDialog()).toBe(false);
    expect(container().parentElement).toBe(document.body);
  });

  it('respects a higher dialog, a field that handles Escape, and an input method', () => {
    openSettings();
    const toast = dialogs.showToast('Could not run command', 'error');
    const confirm = document.getElementById('confirm-modal');
    dialogs.openDialog(confirm);
    jest.advanceTimersByTime(0);
    // A persistent Settings error must not cover the question or its buttons.
    expect(toast.classList.contains('hidden')).toBe(true);
    escape();
    expect(confirm.classList.contains('hidden')).toBe(true);
    expect(settings.contains(toast)).toBe(true);
    expect(toast.classList.contains('hidden')).toBe(false);
    expect(document.activeElement).toBe(field);

    field.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
    escape();
    escape(field, { isComposing: true });
    escape(field, { keyCode: 229 });
    expect(toast.isConnected).toBe(true);
    expect(settings.classList.contains('hidden')).toBe(false);
    escape();
    expect(toast.isConnected).toBe(false);
    expect(settings.classList.contains('hidden')).toBe(false);
  });

  it('brings an existing error along and returns the same stack when Settings closes', async () => {
    const stack = container();
    const toast = dialogs.showToast('Failed', 'error', 100, { source: 'command' });
    openSettings();
    expect(settings.contains(toast)).toBe(true);
    expect(toast.querySelector('.toast-close').getAttribute('aria-label')).toBe('Dismiss');
    expect(dialogs.showToast('Failed', 'error')).toBe(toast);
    expect(messages()).toEqual(['Failed']);
    await dialogs.closeDialog(settings);
    expect(container()).toBe(stack);
    expect(stack.parentElement).toBe(document.body);
    expect(toast.querySelector('.toast-close').getAttribute('aria-label')).toBe('Close');
    expect(toast.isConnected).toBe(true);
    dialogs.dismissToasts('command');
    expect(messages()).toEqual([]);
  });
});

describe('looking at a toast', () => {
  it('stops the clock while the pointer is on it, then gives it a moment more', () => {
    const toast = dialogs.showToast('Reading this', 'info', 2000);

    jest.advanceTimersByTime(1500);
    toast.dispatchEvent(new Event('pointerenter'));
    jest.advanceTimersByTime(60000);
    expect(toast.isConnected).toBe(true);

    toast.dispatchEvent(new Event('pointerleave'));
    // 500 ms were left, which is less than the moment it is given to see it go.
    jest.advanceTimersByTime(1400);
    expect(toast.isConnected).toBe(true);
    jest.advanceTimersByTime(200);
    expect(toast.isConnected).toBe(false);
  });

  it('stops the clock while it has keyboard focus, and not while only one of the two holds it', () => {
    // A warning, the kind that stays to be read and can be reached by Tab (on its close button).
    const toast = dialogs.showToast('Reading this', 'warning', 2000);
    const close = toast.querySelector('.toast-close');

    toast.dispatchEvent(new Event('pointerenter'));
    close.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    toast.dispatchEvent(new Event('pointerleave'));
    jest.advanceTimersByTime(60000);
    expect(toast.isConnected).toBe(true);

    close.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    // The 6 s a warning gets were all left.
    jest.advanceTimersByTime(5900);
    expect(toast.isConnected).toBe(true);
    jest.advanceTimersByTime(200);
    expect(toast.isConnected).toBe(false);
  });

  it('keeps a notice that asks nothing out of the pointer and the Tab order', () => {
    const toast = dialogs.showToast('Reorganize mode on', 'info', 3000, { passive: true });

    expect(toast.classList.contains('toast-passive')).toBe(true);
    expect(toast.hasAttribute('tabindex')).toBe(false);
    toast.click();
    expect(toast.classList.contains('toast-closing')).toBe(false);
    jest.advanceTimersByTime(3100);
    expect(toast.isConnected).toBe(false);
  });
});

describe('the same toast twice, and too many', () => {
  it('folds an identical toast into the one showing and restarts its clock', () => {
    const first = dialogs.showToast('Failed to toggle', 'warning', 1000);
    jest.advanceTimersByTime(4000);

    const second = dialogs.showToast('Failed to toggle', 'warning', 1000);

    expect(second).toBe(first);
    expect(toasts()).toHaveLength(1);
    // A fresh clock: it has the full 6 s again, not the 2 s that were left.
    jest.advanceTimersByTime(5000);
    expect(first.isConnected).toBe(true);
  });

  it('does not fold a toast of another kind with the same words', () => {
    dialogs.showToast('Done', 'success');
    dialogs.showToast('Done', 'error');

    expect(toasts()).toHaveLength(2);
  });

  it('keeps at most three, letting go of the oldest first', () => {
    ['one', 'two', 'three', 'four', 'five'].forEach((name) =>
      dialogs.showToast(name, 'info', 9999)
    );
    jest.advanceTimersByTime(300);

    expect(messages()).toEqual(['three', 'four', 'five']);
  });

  it('lets go of a success before an error that may not have been read', () => {
    dialogs.showToast('error one', 'error');
    dialogs.showToast('saved', 'success', 9999);
    dialogs.showToast('error two', 'error');
    dialogs.showToast('error three', 'error');
    jest.advanceTimersByTime(300);

    expect(messages()).toEqual(['error one', 'error two', 'error three']);
  });

  it('holds one toast at a time in a pin window, which is 168px tall', () => {
    document.body.classList.add('desktop-pin-mode');
    dialogs.showToast('one', 'info', 9999);
    dialogs.showToast('two', 'info', 9999);
    jest.advanceTimersByTime(300);

    expect(messages()).toEqual(['two']);
  });
});

describe('keeping clear of what the toast belongs to', () => {
  // One toast, resting 20px above the bottom of the window, where the stylesheet puts the stack.
  beforeEach(() => {
    setRect(container(), { top: window.innerHeight - 80, bottom: window.innerHeight - 20 });
  });

  const footer = (top) => {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML =
      '<div class="modal-content"><div class="modal-footer"><button>Save</button></div></div>';
    document.body.appendChild(modal);
    setRect(modal.querySelector('.modal-footer'), { top, bottom: top + 40 });
    return modal;
  };

  it('stacks above an open dialog footer, even for a toast that was already showing', () => {
    dialogs.showToast('Already up', 'error');
    expect(container().style.bottom).toBe('');

    const modal = footer(window.innerHeight - 60);
    dialogs.openDialog(modal);

    // The dialog opening is what lifts the stack: nothing new was shown.
    expect(container().style.bottom).toBe('68px');
  });

  it('comes back down when the dialog closes, whether or not another toast is shown', async () => {
    const modal = footer(window.innerHeight - 60);
    dialogs.openDialog(modal);
    dialogs.showToast('Over the dialog', 'error');
    expect(container().style.bottom).toBe('68px');

    await dialogs.closeDialog(modal);

    expect(container().style.bottom).toBe('');
  });

  it('follows a dialog that changes size, on resize', () => {
    const modal = footer(window.innerHeight - 60);
    dialogs.openDialog(modal);
    dialogs.showToast('Over the dialog', 'error');

    setRect(modal.querySelector('.modal-footer'), {
      top: window.innerHeight - 120,
      bottom: window.innerHeight - 80,
    });
    window.dispatchEvent(new Event('resize'));

    expect(container().style.bottom).toBe('128px');
  });

  // The dialog is handed back open and empty, and its caller builds the footer afterwards.
  const openEmptyDialog = () => {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = '<div class="modal-content"><div class="modal-body"></div></div>';
    document.body.appendChild(modal);
    dialogs.openDialog(modal);
    return modal;
  };
  const addFooter = (modal, top) => {
    const bar = document.createElement('div');
    bar.className = 'modal-footer';
    setRect(bar, { top, bottom: top + 40 });
    modal.querySelector('.modal-content').appendChild(bar);
    return bar;
  };

  it('moves above a footer that is built after the dialog opened', async () => {
    dialogs.showToast('Already up', 'error');
    const modal = openEmptyDialog();
    expect(container().style.bottom).toBe('');

    addFooter(modal, window.innerHeight - 60);
    await jest.advanceTimersByTimeAsync(0);

    expect(container().style.bottom).toBe('68px');
  });

  it('moves above a footer that replaces the dialog contents', async () => {
    dialogs.showToast('Already up', 'error');
    const modal = openEmptyDialog();

    modal.querySelector('.modal-content').replaceChildren();
    addFooter(modal, window.innerHeight - 100);
    await jest.advanceTimersByTimeAsync(0);

    expect(container().style.bottom).toBe('108px');
  });

  it('comes back down when the footer is taken out of an open dialog', async () => {
    const modal = footer(window.innerHeight - 60);
    dialogs.openDialog(modal);
    dialogs.showToast('Over the dialog', 'error');
    expect(container().style.bottom).toBe('68px');

    modal.querySelector('.modal-footer').remove();
    await jest.advanceTimersByTimeAsync(0);

    expect(container().style.bottom).toBe('');
  });

  it('stops watching a dialog once it has closed', async () => {
    const disconnect = jest.spyOn(MutationObserver.prototype, 'disconnect');
    try {
      const modal = openEmptyDialog();
      expect(disconnect).not.toHaveBeenCalled();

      await dialogs.closeDialog(modal, { remove: true });

      expect(disconnect).toHaveBeenCalledTimes(1);
    } finally {
      disconnect.mockRestore();
    }
  });

  it('watches a dialog once, however often it is opened while showing', () => {
    const observe = jest.spyOn(MutationObserver.prototype, 'observe');
    try {
      const modal = openEmptyDialog();
      dialogs.openDialog(modal);
      expect(observe).toHaveBeenCalledTimes(1);
    } finally {
      observe.mockRestore();
    }
  });

  it('ignores the footer of a dialog that is closing', () => {
    const modal = footer(window.innerHeight - 60);
    modal.classList.add('modal-closing');
    dialogs.showToast('After it', 'error');

    expect(container().style.bottom).toBe('');
  });

  it('stays above the first-run wizard buttons', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="first-run-onboarding"><div class="first-run-actions"></div></div>'
    );
    setRect(document.querySelector('.first-run-actions'), {
      top: window.innerHeight - 90,
      bottom: window.innerHeight - 50,
    });
    dialogs.showToast('Over the wizard', 'error');
    expect(container().style.bottom).toBe('98px');
  });

  it('stays down below a short dialog whose footer is higher up the window', () => {
    // Under the footer there is only the backdrop; above it, the dialog's own question.
    const modal = footer(window.innerHeight / 2);
    dialogs.openDialog(modal);
    dialogs.showToast('Over the backdrop', 'error');

    expect(container().style.bottom).toBe('');
  });

  it('moves above each footer it would meet on the way up, with one dialog over another', () => {
    dialogs.openDialog(footer(window.innerHeight - 60));
    // Lifted above the lower footer, the 60px stack would reach this one.
    dialogs.openDialog(footer(window.innerHeight - 150));
    dialogs.showToast('Over both', 'error');

    expect(container().style.bottom).toBe('158px');
  });

  it('prefers the dialog over what is behind it', () => {
    connectionPanel({ top: 100, bottom: window.innerHeight - 30 });
    const modal = footer(window.innerHeight - 60);
    dialogs.openDialog(modal);
    dialogs.showToast('Over the dialog', 'error');

    expect(container().style.bottom).toBe('68px');
  });

  // The connection panel, with its title, message and buttons, where `rect` says; and the window's
  // header above it, 40px tall.
  function connectionPanel(rect) {
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div class="widget-header"></div>
       <div class="widget-content"><div class="widget-state-panel">
         <h3 class="widget-state-title"></h3><p class="widget-state-copy"></p>
         <div class="widget-state-actions"></div>
       </div></div>`
    );
    setRect(document.querySelector('.widget-header'), { top: 0, bottom: 40 });
    const panel = document.querySelector('.widget-state-panel');
    setRect(panel, rect);
    // The buttons are the panel's last 60px.
    setRect(panel.querySelector('.widget-state-actions'), {
      top: rect.bottom - 60,
      bottom: rect.bottom - 20,
    });
    return panel;
  }

  // A stack of 60px toasts with 8px between them, as tall as the toasts on screen, resting 20px
  // above the bottom of the window or wherever layoutToasts moved it.
  function stackOfToasts() {
    container().getBoundingClientRect = () => {
      const shown = toasts().filter((toast) => !toast.classList.contains('toast-held')).length;
      const bottom = window.innerHeight - (parseFloat(container().style.bottom) || 20);
      return { left: 0, right: 100, top: bottom - (shown * 68 - 8), bottom };
    };
  }

  // The panel sits above Quick Access, so in the default window it is halfway up and the stack
  // rests below it, over the dimmed tiles.
  it('stays down, over the dimmed tiles, when the connection panel is higher up the window', () => {
    connectionPanel({ top: 200, bottom: window.innerHeight - 260 });
    dialogs.showToast('Could not run command', 'error');

    expect(container().style.bottom).toBe('');
  });

  // Docked above the panel's buttons, the stack covered the panel's title and message, and an error
  // stays until it is dismissed. The weather and media cards above the panel say nothing new.
  it('goes above the whole connection panel where it would cover it, under the header', () => {
    connectionPanel({ top: window.innerHeight - 200, bottom: window.innerHeight - 30 });
    dialogs.showToast('Could not run command', 'error');

    expect(container().style.bottom).toBe('208px');
  });

  it('keeps its gap from a panel that ends just above it', () => {
    // The panel ends 4px above the stack: closer than the 8px gap, so it moves.
    connectionPanel({ top: 300, bottom: window.innerHeight - 84 });
    dialogs.showToast('Could not run command', 'error');

    expect(container().style.bottom).toBe(`${window.innerHeight - 292}px`);
  });

  describe('with more toasts than fit beside the connection panel', () => {
    // Under the panel there is room for two toasts, and above it, under the header, for none.
    const tallPanel = () => connectionPanel({ top: 100, bottom: window.innerHeight - 160 });

    it('holds back the oldest, and keeps the newest on screen clear of the panel', () => {
      tallPanel();
      stackOfToasts();
      ['first', 'second', 'third'].forEach((name) => dialogs.showToast(name, 'error'));

      const held = toasts().filter((toast) => toast.classList.contains('toast-held'));
      expect(held.map((toast) => toast.textContent)).toEqual(['first']);
      expect(container().style.bottom).toBe('');
      expect(messages()).toEqual(['first', 'second', 'third']);
    });

    // Hidden, the toast the user had tabbed to would drop the keyboard focus to the page.
    it('holds back the next oldest instead of one with the keyboard focus in it', () => {
      tallPanel();
      stackOfToasts();
      ['first', 'second'].forEach((name) => dialogs.showToast(name, 'error'));
      const focused = toasts()[0].querySelector('.toast-close');
      focused.focus();
      dialogs.showToast('third', 'error');

      const held = toasts().filter((toast) => toast.classList.contains('toast-held'));
      expect(held.map((toast) => toast.textContent)).toEqual(['second']);
      expect(document.activeElement).toBe(focused);
    });

    it('brings them back once the panel has gone', () => {
      tallPanel();
      stackOfToasts();
      ['first', 'second', 'third'].forEach((name) => dialogs.showToast(name, 'error'));

      document.querySelector('.widget-state-panel').remove();
      window.dispatchEvent(new Event('resize'));

      expect(document.querySelectorAll('.toast-held')).toHaveLength(0);
    });

    // Out of sight, a success or a warning would run out unseen and never come back.
    it('stops the clock of a toast it holds back, and runs the rest of it once it is back', () => {
      tallPanel();
      stackOfToasts();
      const first = dialogs.showToast('first', 'success', 4000);
      jest.advanceTimersByTime(1000);
      ['second', 'third'].forEach((name) => dialogs.showToast(name, 'error'));
      expect(first.classList.contains('toast-held')).toBe(true);

      jest.advanceTimersByTime(60 * 1000);
      expect(first.isConnected).toBe(true);

      document.querySelector('.widget-state-panel').remove();
      window.dispatchEvent(new Event('resize'));
      expect(first.classList.contains('toast-held')).toBe(false);
      // The 3 s it had left when it was held back.
      jest.advanceTimersByTime(2900);
      expect(first.isConnected).toBe(true);
      jest.advanceTimersByTime(200);
      expect(first.isConnected).toBe(false);
    });

    // Layout runs on every resize and every new toast; each pass shows the held toasts before hiding
    // them again, so the clock must not start and stop with it, and a second hold must keep the
    // time the first left.
    it('keeps the time a toast has left across repeated layouts and a second hold', () => {
      tallPanel();
      stackOfToasts();
      const first = dialogs.showToast('first', 'success', 10000);
      jest.advanceTimersByTime(1000);
      ['second', 'third'].forEach((name) => dialogs.showToast(name, 'error'));
      expect(first.classList.contains('toast-held')).toBe(true);
      for (let pass = 0; pass < 3; pass += 1) window.dispatchEvent(new Event('resize'));
      // Errors never expire, so a running timer could only be the held toast's.
      expect(jest.getTimerCount()).toBe(0);
      jest.advanceTimersByTime(60 * 1000);

      document.querySelector('.widget-state-panel').remove();
      window.dispatchEvent(new Event('resize'));
      expect(first.classList.contains('toast-held')).toBe(false);
      jest.advanceTimersByTime(4000);

      tallPanel();
      window.dispatchEvent(new Event('resize'));
      expect(first.classList.contains('toast-held')).toBe(true);
      expect(jest.getTimerCount()).toBe(0);
      jest.advanceTimersByTime(60 * 1000);
      expect(first.isConnected).toBe(true);

      document.querySelector('.widget-state-panel').remove();
      window.dispatchEvent(new Event('resize'));
      // 10 s, less the 1 s before the first hold and the 4 s between the two.
      jest.advanceTimersByTime(4900);
      expect(first.isConnected).toBe(true);
      jest.advanceTimersByTime(200);
      expect(first.isConnected).toBe(false);
    });

    // Hidden from under the pointer, a toast can hear that the pointer left while it is still held.
    it('keeps the clock of a held toast stopped when the pointer leaves it', () => {
      tallPanel();
      stackOfToasts();
      const first = dialogs.showToast('Careful', 'warning');
      first.dispatchEvent(new Event('pointerenter'));
      ['second', 'third'].forEach((name) => dialogs.showToast(name, 'error'));
      first.dispatchEvent(new Event('pointerleave'));

      jest.advanceTimersByTime(60 * 1000);
      expect(first.isConnected).toBe(true);

      // A newer toast going makes room for it again, with all of its 6 s reading time ahead of it.
      dialogs.dismissToast(toasts()[2]);
      expect(first.classList.contains('toast-held')).toBe(false);
      jest.advanceTimersByTime(5900);
      expect(first.isConnected).toBe(true);
      jest.advanceTimersByTime(200);
      expect(first.isConnected).toBe(false);
    });

    it('goes above the panel with all of them when there is room there', () => {
      connectionPanel({ top: 300, bottom: window.innerHeight - 30 });
      stackOfToasts();
      ['first', 'second', 'third'].forEach((name) => dialogs.showToast(name, 'error'));

      expect(document.querySelectorAll('.toast-held')).toHaveLength(0);
      expect(container().style.bottom).toBe(`${window.innerHeight - 292}px`);
    });

    // With no room on either side even for one toast, the panel's buttons stay within reach.
    it('keeps a toast with no room anywhere off the panel buttons', () => {
      connectionPanel({ top: 60, bottom: window.innerHeight - 10 });
      stackOfToasts();
      ['first', 'second'].forEach((name) => dialogs.showToast(name, 'error'));

      expect(toasts()[0].classList.contains('toast-held')).toBe(true);
      expect(container().style.bottom).toBe('78px');
    });
  });

  // In a short window the panel starts below the fold; scrolling brings it up to where the stack
  // rests, and an error there stays until it is dismissed.
  it('moves above the connection panel that a scroll brings under it', () => {
    const panel = connectionPanel({
      top: window.innerHeight + 200,
      bottom: window.innerHeight + 380,
    });
    dialogs.showToast('Could not run command', 'error');
    expect(container().style.bottom).toBe('');

    setRect(panel, { top: window.innerHeight - 200, bottom: window.innerHeight - 20 });
    // Several scroll events in one frame only need one layout.
    const frame = jest.spyOn(window, 'requestAnimationFrame');
    try {
      const content = document.querySelector('.widget-content');
      content.dispatchEvent(new Event('scroll'));
      content.dispatchEvent(new Event('scroll'));
      expect(frame).toHaveBeenCalledTimes(1);
    } finally {
      frame.mockRestore();
    }
    jest.advanceTimersByTime(16);

    expect(container().style.bottom).toBe('208px');
  });

  it('leaves the stack alone on a scroll that moves none of what it keeps clear of', () => {
    document.body.insertAdjacentHTML('beforeend', '<div class="widget-content"></div>');
    const panel = connectionPanel({
      top: window.innerHeight + 200,
      bottom: window.innerHeight + 380,
    });
    // The panel is outside the page that scrolls.
    document.body.appendChild(panel);
    dialogs.showToast('Could not run command', 'error');

    setRect(panel, { top: window.innerHeight - 200, bottom: window.innerHeight - 20 });
    document.querySelector('.widget-content').dispatchEvent(new Event('scroll'));
    jest.advanceTimersByTime(16);

    expect(container().style.bottom).toBe('');
  });

  it('leaves a surface that has scrolled out of view alone', () => {
    connectionPanel({ top: window.innerHeight + 200, bottom: window.innerHeight + 380 });
    dialogs.showToast('Nothing to cover', 'error');

    expect(container().style.bottom).toBe('');
  });
});

describe('without a toast container', () => {
  it('returns nothing and throws nothing', () => {
    document.body.innerHTML = '';

    expect(dialogs.showToast('Nowhere', 'error')).toBeUndefined();
    // Opening and closing a dialog lays the stack out again, which has nothing to lay out.
    const modal = document.createElement('div');
    document.body.appendChild(modal);
    expect(() => {
      dialogs.openDialog(modal);
      dialogs.closeDialog(modal);
    }).not.toThrow();
  });
});
