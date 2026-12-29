const fs = require('fs');
const path = require('path');
const { ui, state, mockElectronAPI, mockRequest, reportResize } = require('../helpers/ui-harness');
const { setLocaleBootstrap, formatNumber, t } = require('../../src/i18n.js');
const arabic = require('../../locale-packs/ar.json');

const page = new DOMParser().parseFromString(
  fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8'),
  'text/html'
);
const strip = () => document.querySelector('.quick-access-tab-scroll');
const tab = () => document.getElementById('quick-access-tab-right-now');
const dot = () => document.querySelector('.right-now-alarm-dot');
const shortcut = () => document.getElementById('right-now-alarm-btn');
const live = () => document.getElementById('right-now-alarm-live');
const alarmChip = () =>
  document.querySelector('.right-now-chip[data-group="alarms"] .right-now-chip-count');
const smoke = (value, id = 'binary_sensor.hall_smoke') => ({
  entity_id: id,
  state: value,
  attributes: { device_class: 'smoke', friendly_name: 'Hall smoke' },
});
const panel = (value) => ({ entity_id: 'alarm_control_panel.home', state: value, attributes: {} });

async function change(...entities) {
  entities.forEach((entity) => state.setEntityState(entity));
  ui.refreshRightNowPage(entities.map((entity) => entity.entity_id));
  await jest.advanceTimersByTimeAsync(151);
}

function showPages(number = 1, active = 0, rightNowPageAfter = null) {
  const customTabs = ['Home', 'Bedroom', 'Kitchen', 'Living room', 'Office', 'Garage']
    .slice(0, number)
    .map((name) => ({ id: name.toLowerCase(), name, entityIds: ['light.desk'] }));
  state.setConfig({
    ...state.CONFIG,
    ui: { ...state.CONFIG.ui, rightNowPage: true },
    customTabs,
    activeTabId: customTabs[active].id,
    favoriteEntities: ['light.desk'],
    rightNowPageAfter,
  });
  ui.renderQuickControls();
}

// jsdom does not lay out the widget. Give it the measured clipping rectangles and let the
// renderer react to scrolling, resizing and the whole strip moving past the fixed header.
let layout;
let intersection;
const observed = new Set();
const scrollIntoView = jest.fn();
beforeAll(() => {
  // jsdom rematches the entire widget stylesheet on every computed style read. Keep the
  // actual header, alarm and strip rules for this suite, including the shared visibility rule.
  const style = document.head.querySelector('style');
  const relevant =
    /\.hidden\b|\.control-btn\b|\.header-controls\b|right-now-alarm|quick-access-tab/;
  style.textContent = [...style.sheet.cssRules]
    .filter((rule) => relevant.test(rule.selectorText))
    .map((rule) => rule.cssText)
    .join('\n');

  window.IntersectionObserver = class {
    constructor(callback, options) {
      intersection = { callback, options };
    }
    observe(target) {
      observed.add(target);
    }
    disconnect() {
      observed.clear();
    }
  };
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
});
afterAll(() => {
  delete window.IntersectionObserver;
  delete HTMLElement.prototype.scrollIntoView;
});

beforeEach(() => {
  jest.useFakeTimers();
  document.body.replaceChildren(
    ...['.widget-header', '.widget-content', '#right-now-alarm-live'].map((selector) =>
      page.querySelector(selector).cloneNode(true)
    )
  );
  layout = { start: 14, end: 294, top: 250, dotX: 188 };
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
  const original = HTMLElement.prototype.getBoundingClientRect;
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
    const { start, end, top, dotX } = layout;
    if (this.matches('.widget-content')) return new DOMRect(0, 41, window.innerWidth, 559);
    if (this.matches('.quick-access-tab-scroll')) return new DOMRect(start, top, end - start, 32);
    if (this.matches('.right-now-alarm-dot')) return new DOMRect(dotX, top + 9, 14, 14);
    if (this.matches('.widget-header #right-now-alarm-btn:not(.hidden)'))
      return new DOMRect(window.innerWidth - 180, 8, 42, 24);
    return original.call(this);
  });
  state.setStates({
    'light.desk': { entity_id: 'light.desk', state: 'off', attributes: { friendly_name: 'Desk' } },
  });
  mockRequest.mockImplementation(async ({ type }) => ({
    success: true,
    result:
      type === 'config/entity_registry/list'
        ? [
            { entity_id: 'binary_sensor.hidden', hidden_by: 'user' },
            { entity_id: 'binary_sensor.disabled', disabled_by: 'integration' },
          ]
        : [],
  }));
});

afterEach(() => {
  ui.exitReorganizeMode();
  ui.leaveRightNowPage({ render: false });
  state.setStates({});
  ui.renderQuickControls();
  ui.invalidateRightNowRegistry();
  setLocaleBootstrap({ activeLocale: 'en', messages: {} });
  jest.restoreAllMocks();
  jest.useRealTimers();
});

function expectHeaderCount(count) {
  const action = shortcut();
  expect(action).not.toBeNull();
  expect(action.closest('.widget-header .header-controls')).not.toBeNull();
  expect(getComputedStyle(action).display).not.toBe('none');
  const bounds = action.getBoundingClientRect();
  expect(bounds.width).toBeGreaterThan(0);
  expect(bounds.height).toBeGreaterThan(0);
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(window.innerWidth);
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  expect(bounds.bottom).toBeLessThanOrEqual(
    document.querySelector('.widget-content').getBoundingClientRect().top
  );
  expect(action.textContent).toBe(formatNumber(count));
  expect(action.getAttribute('aria-label')).toContain(
    t('Alarms going off: {{count}}', { count: formatNumber(count) })
  );
  expect(action.getAttribute('aria-label')).toContain(t('Show the Right now page'));
}

function trackAnnouncements() {
  const messages = [];
  const observer = new MutationObserver(() => messages.push(live().textContent));
  observer.observe(live(), { childList: true });
  return () => {
    observer.disconnect();
    return messages;
  };
}

it.each([
  { name: 'Home with six pages', pages: 6, dotX: 666 },
  { name: 'Home in a narrow window', pages: 2, width: 320, end: 191, dotX: 274 },
  { name: 'the last page with Right now first', pages: 6, last: true, dotX: -400 },
  {
    name: 'the last page in Arabic',
    pages: 6,
    last: true,
    rtl: true,
    start: 206,
    end: 486,
    dotX: 666,
  },
])(
  'keeps alarms visible on $name without moving the page or its focus',
  async ({ pages, last, rtl, width = 500, start = 14, end = 294, dotX }) => {
    if (rtl) setLocaleBootstrap({ activeLocale: 'ar', messages: arabic.messages });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.assign(layout, { start, end, dotX });
    showPages(pages, last ? pages - 1 : 0, last ? '' : null);
    const selected = strip().querySelector('[aria-selected="true"]');
    selected.focus();
    expect(shortcut()).toBeNull();
    expect(live().textContent).toBe('');

    await change(smoke('on'));
    expectHeaderCount(1);
    expect(document.activeElement).toBe(selected);
    expect(ui.isRightNowPageShowing()).toBe(false);
    await change(panel('triggered'));
    expectHeaderCount(2);
    await change(smoke('off'));
    expectHeaderCount(1);
    await change(panel('disarmed'));
    expect(shortcut()).toBeNull();
    expect(dot()).toBeNull();
    expect(observed.size).toBe(0);
    expect(live().textContent).toBe(t('Alarms going off: {{count}}', { count: formatNumber(0) }));
    expect(ui.isRightNowPageShowing()).toBe(false);
    expect(strip().querySelector('[aria-selected="true"]')).toBe(selected);
    expect(document.activeElement).toBe(selected);
    expect(state.CONFIG.activeTabId).toBe(selected.dataset.tab);
    expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
    expect(scrollIntoView).not.toHaveBeenCalled();
  }
);

it('keeps the header clear when the dot fits, and announces a count change only once', async () => {
  showPages();
  const announcements = trackAnnouncements();
  await change(smoke('on'));
  expect(dot().querySelector('.right-now-alarm-dot-count').textContent).toBe('1');
  expect(getComputedStyle(shortcut()).display).toBe('none');
  layout.dotX = 290;
  strip().dispatchEvent(new Event('scroll'));
  expectHeaderCount(1);
  layout.end = 340;
  reportResize(strip());
  expect(getComputedStyle(shortcut()).display).toBe('none');
  ui.renderQuickControls();
  await change(smoke('on'));
  await change(panel('triggered'));
  await change(smoke('off'), panel('disarmed'));
  expect(live().getAttribute('role')).toBe('status');
  expect(announcements()).toEqual([
    'Alarms going off: 1',
    'Alarms going off: 2',
    'Alarms going off: 0',
  ]);
});

it.each(['ltr', 'rtl'])(
  'shows a shortcut while a full count sits under the %s fade',
  async (dir) => {
    showPages(6);
    const scroller = strip();
    scroller.style.direction = dir;
    Object.defineProperties(scroller, {
      clientWidth: { value: layout.end - layout.start },
      scrollWidth: { value: 720 },
    });
    layout.dotX = dir === 'ltr' ? layout.end - 16 : layout.start + 2;
    scroller.dispatchEvent(new Event('scroll'));
    await change(smoke('on'));
    expectHeaderCount(1);
    scroller.scrollLeft = dir === 'ltr' ? 40 : -40;
    layout.dotX = 140;
    scroller.dispatchEvent(new Event('scroll'));
    expect(getComputedStyle(shortcut()).display).toBe('none');
  }
);

it('tracks vertical clipping, including a new dot after the strip is rebuilt', async () => {
  showPages();
  await change(smoke('on'));
  const oldDot = dot();
  ui.renderQuickControls();
  expect(dot()).not.toBe(oldDot);
  expect([...observed]).toEqual([dot()]);
  expect(intersection.options.threshold).toBe(1);
  for (const top of [20, 590, 250]) {
    layout.top = top;
    intersection.callback([{ target: dot() }]);
    if (top === 250) expect(getComputedStyle(shortcut()).display).toBe('none');
    else expectHeaderCount(1);
  }
});

it('uses the same filtered count as the alarms list and takes the keyboard there on request', async () => {
  layout.dotX = 666;
  showPages(6);
  const announcements = trackAnnouncements();
  await change(
    smoke('on'),
    panel('triggered'),
    smoke('on', 'binary_sensor.hidden'),
    smoke('on', 'binary_sensor.disabled'),
    {
      entity_id: 'binary_sensor.printer',
      state: 'on',
      attributes: { device_class: 'problem' },
    }
  );
  expectHeaderCount(2);
  expect(announcements()).toEqual(['Alarms going off: 2']);
  shortcut().focus();
  shortcut().click();
  expect(ui.isRightNowPageShowing()).toBe(true);
  expect(document.activeElement).toBe(tab());
  expect(scrollIntoView.mock.instances.at(-1)).toBe(tab());
  expect(alarmChip().textContent).toBe(shortcut().textContent);
  expect(ui.getActiveQuickAccessEntityIds().slice(0, 2).sort()).toEqual([
    'alarm_control_panel.home',
    'binary_sensor.hall_smoke',
  ]);
  // Scrolling past the alarms on Right now must still leave a route back to them.
  layout.dotX = 188;
  layout.top = -90;
  intersection.callback([{ target: dot() }]);
  expectHeaderCount(2);
  shortcut().click();
  expect(scrollIntoView).toHaveBeenCalledTimes(2);
  expect(document.activeElement).toBe(tab());
  await change(panel('disarmed'));
  expectHeaderCount(1);
  expect(alarmChip().textContent).toBe(shortcut().textContent);
  await change(smoke('off'));
  expect(shortcut()).toBeNull();
  expect(alarmChip()).toBeNull();
  expect(document.activeElement).toBe(tab());
  expect(ui.isRightNowPageShowing()).toBe(true);
  expect(mockElectronAPI.updateConfig).not.toHaveBeenCalled();
});

it('stays quiet when the first registry read filters out every alarm', async () => {
  showPages();
  const announcements = trackAnnouncements();
  await change(smoke('on', 'binary_sensor.hidden'), smoke('on', 'binary_sensor.disabled'));
  await jest.advanceTimersByTimeAsync(200);
  expect(announcements()).toEqual([]);
  expect(shortcut()).toBeNull();
  expect(dot()).toBeNull();
});

it('shows an alarm immediately and still announces it when the registry is slow', async () => {
  mockRequest.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { success: true, result: [] };
  });
  layout.dotX = 666;
  showPages(6);
  const announcements = trackAnnouncements();
  await change(smoke('on'));
  expectHeaderCount(1);
  await jest.advanceTimersByTimeAsync(150);
  expect(live().textContent).toBe('Alarms going off: 1');
  await jest.advanceTimersByTimeAsync(500);
  expect(announcements()).toEqual(['Alarms going off: 1']);
});

it('keeps the move-only page usable for reordering and routes to alarms from Reorganize', async () => {
  showPages();
  await change(smoke('on'));
  ui.enterReorganizeMode();
  expectHeaderCount(1);
  const moving = tab();
  moving.focus();
  await change(panel('triggered'));
  expect(dot()).toBeNull();
  expect(moving.title).toBe('Right now\nDrag to move');
  expect(moving.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(moving);
  expect(ui.isRightNowPageShowing()).toBe(false);
  expectHeaderCount(2);
  await change(panel('disarmed'), smoke('off'));
  expect(shortcut()).toBeNull();
  expect(document.activeElement).toBe(moving);
  await change(smoke('on'));
  expectHeaderCount(1);
  shortcut().click();
  expect(tab().getAttribute('aria-selected')).toBe('true');
  expect(alarmChip().textContent).toBe('1');
  expect(getComputedStyle(shortcut()).display).toBe('none');
  expect(mockElectronAPI.setDesktopPinEditMode).toHaveBeenLastCalledWith(false);
});

it('keeps a focused shortcut until blur and removes it when Right now is disabled', async () => {
  layout.dotX = 666;
  showPages();
  await change(smoke('on'));
  shortcut().focus();
  layout.dotX = 188;
  reportResize(strip());
  expect(document.activeElement).toBe(shortcut());
  expectHeaderCount(1);
  tab().focus();
  expect(getComputedStyle(shortcut()).display).toBe('none');
  state.setConfig({ ...state.CONFIG, ui: { ...state.CONFIG.ui, rightNowPage: false } });
  ui.renderQuickControls();
  expect(shortcut()).toBeNull();
  expect(live().textContent).toBe('');
  await change(panel('triggered'));
  expect(shortcut()).toBeNull();
});

it('keeps focus in the header if the alarm clears while the shortcut has focus', async () => {
  layout.dotX = 666;
  showPages(6);
  await change(smoke('on'));
  const action = shortcut();
  action.focus();
  await change(panel('triggered'));
  expect(document.activeElement).toBe(action);
  await change(smoke('off'), panel('disarmed'));
  expect(shortcut()).toBeNull();
  expect(document.activeElement).toBe(document.getElementById('command-palette-btn'));
  expect(ui.isRightNowPageShowing()).toBe(false);
});
