/**
 * Two presses for an action that must not happen by accident, where there is no room for a
 * confirmation dialog: an Unlock on a desktop pin, or on a pop-up alert card that appears over
 * whatever the user is clicking. The first press turns the button into a question for a few
 * seconds; a second press inside them runs the action. Left alone, the button goes back.
 *
 * The button says it is asking with data-confirming="true", which the styles and tests read.
 */

const PRESS_CONFIRMATION_MS = 4000;

// A native button clicks on every Enter keydown. Stop repeats before they become clicks,
// which carry no repeat flag and can also come from assistive technology.
export function preventRepeatedEnter(event) {
  if (event.key === 'Enter' && event.repeat) event.preventDefault();
}

/**
 * @param {Object} options
 * @param {(button: HTMLElement) => () => void} options.ask Shows the question on the button (its
 *   label and aria-label) and returns what puts the button back.
 * @param {number} [options.ms] How long the question waits for the second press.
 * @returns {{confirm: (button: HTMLElement) => boolean, cancel: (button: HTMLElement) => void,
 *   isAsking: (button: HTMLElement) => boolean}} confirm is true when this press may run the
 *   action; cancel puts a button that is asking back; isAsking says whether it is asking now.
 */
export function createPressConfirmation({ ask, ms = PRESS_CONFIRMATION_MS }) {
  const asking = new WeakMap();

  const cancel = (button) => {
    const pending = asking.get(button);
    if (!pending) return;
    clearTimeout(pending.timer);
    asking.delete(button);
    delete button.dataset.confirming;
    pending.restore();
  };

  const confirm = (button) => {
    if (asking.has(button)) {
      cancel(button);
      return true;
    }
    const restore = ask(button);
    button.dataset.confirming = 'true';
    asking.set(button, { restore, timer: setTimeout(() => cancel(button), ms) });
    return false;
  };

  return { confirm, cancel, isAsking: (button) => asking.has(button) };
}
