/**
 * @jest-environment jsdom
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const calendar = require('../../src/seasonal-calendar.js');

// The line under "Holiday decorations" in Settings > Appearance says what the calendar is doing.
// A holiday held back for a newcomer (see holdsSeasonalTheme in renderer.js) is not "on": the
// line says what it is waiting for instead of naming a holiday nobody can see.
describe('the seasonal status line in Settings', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../src/settings/appearance.js'), 'utf8');
  const syncSeasonalControls = source.slice(
    source.indexOf('function syncSeasonalControls('),
    source.indexOf('/**\n * Dim the rows the Readable preset replaces')
  );
  // 10 December: Christmas is the holiday the calendar has on.
  const DECEMBER = new Date(2026, 11, 10, 12);

  // The calendar helpers spread into the context below were loaded outside it, so they read the
  // real clock through Date.now (normalizeSeasonalSettings defaults its "now" to it). Pin that
  // clock too, or the picked-holiday case fails once the real date passes its showUntil.
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(DECEMBER.getTime());
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const statusFor = (ui, seasonalEffects) => {
    document.body.innerHTML =
      '<input id="seasonal-enabled" type="checkbox"><p id="seasonal-status"></p>';
    const context = vm.createContext({
      document,
      window: { seasonalEffects },
      Date: class extends Date {
        constructor(...args) {
          super(...(args.length ? args : [DECEMBER.getTime()]));
        }
      },
      t: (text, values = {}) =>
        text.replace(/\{\{(\w+)\}\}/g, (_match, name) => String(values[name] ?? '')),
      ...calendar,
      inputsDraft: { seasonalEnabledTouched: false },
      prefersReducedMotion: () => false,
      formatSeasonalRange: () => '',
      formatSeasonalDate: () => 'a date',
      formatClockDateTime: () => 'a time',
      getClockFaceTimeOptions: () => ({}),
      ui,
    });
    vm.runInContext(`${syncSeasonalControls}\nsyncSeasonalControls(ui);`, context);
    return document.getElementById('seasonal-status').textContent;
  };

  it('finds the function it tests', () => {
    expect(syncSeasonalControls).toMatch(/^function syncSeasonalControls\(/);
  });

  it('says the holiday is on when it shows', () => {
    expect(statusFor({ seasonal: { enabled: true } }, { isHeld: () => false })).toBe(
      'Christmas is on until a date.'
    );
    // A window with no manager (the panel preview) says the same.
    expect(statusFor({ seasonal: { enabled: true } }, undefined)).toBe(
      'Christmas is on until a date.'
    );
  });

  it('says what a held holiday is waiting for', () => {
    expect(statusFor({ seasonal: { enabled: true } }, { isHeld: () => true })).toBe(
      'Christmas will show once setup is finished and a page has its first tile.'
    );
  });

  it('still says a picked holiday is showing: that one is not held', () => {
    const picked = { enabled: true, show: 'halloween', showUntil: DECEMBER.getTime() + 3600000 };
    expect(statusFor({ seasonal: picked }, { isHeld: () => true })).toBe(
      'Showing Halloween until a time.'
    );
  });
});
