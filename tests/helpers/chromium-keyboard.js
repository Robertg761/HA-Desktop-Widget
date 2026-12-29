// jsdom dispatches key events without Chromium's default button clicks. Enter clicks on
// each uncancelled keydown (including repeats), Space once on release.
function holdKey(target, key) {
  target.focus();
  const isButton = target instanceof HTMLButtonElement;
  const dispatch = (type, repeat = false) => {
    const event = new KeyboardEvent(type, { key, repeat, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  const down = (repeat) => {
    const event = dispatch('keydown', repeat);
    if (isButton && key === 'Enter' && !event.defaultPrevented) target.click();
    return event;
  };
  const first = down(false);
  return {
    repeat: () => down(true),
    release() {
      const up = dispatch('keyup');
      if (isButton && key === ' ' && !first.defaultPrevented && !up.defaultPrevented)
        target.click();
    },
  };
}

module.exports = { holdKey };
