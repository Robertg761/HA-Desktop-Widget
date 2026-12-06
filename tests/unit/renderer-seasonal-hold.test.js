/**
 * @jest-environment jsdom
 */

// A newcomer's first screens look the way the app normally does: a holiday the calendar brought
// round waits until the wizard is closed and a page has its first tile. The renderer says when; how
// a held holiday looks is in seasonal-effects.test.js.
const { triggerMockEvent } = require('../mocks/electron.js');
const { createRendererHarness, warmUpRenderer } = require('../helpers/renderer-harness');

describe('holding the seasonal theme for a newcomer', () => {
  const harness = createRendererHarness();
  const { flushAsync } = harness;
  let seasonal;

  const freshConfig = () => ({
    homeAssistant: { url: '', token: 'YOUR_LONG_LIVED_ACCESS_TOKEN' },
    favoriteEntities: [],
    entityAlerts: { enabled: false, alerts: {} },
    globalHotkeys: { enabled: false, hotkeys: {} },
    ui: { theme: 'auto', enableInteractionDebugLogs: false },
  });
  const connected = (customTabs) => ({
    ...freshConfig(),
    homeAssistant: { url: 'http://ha.local:8123', token: 'legacy-token', authMethod: 'token' },
    customTabs,
    activeTabId: customTabs[0].id,
  });
  const emptyPage = () => [{ id: 'home', name: 'Home', entityIds: [] }];
  const firstPage = () => [{ id: 'home', name: 'Home', entityIds: ['light.desk'] }];

  const loadRenderer = async (config, shellHtml = '<main class="widget-content"></main>') => {
    seasonal = null;
    // The renderer makes one manager for the window; this stands in for it and keeps what the
    // renderer handed it.
    jest.doMock('../../src/seasonal-effects.js', () => ({
      SeasonalEffectsManager: class {
        constructor(_canvasId, options = {}) {
          this.isHeld = options.isHeld;
          this.apply = jest.fn();
          // What each refresh was told: whether the holiday was held when it asked.
          this.refresh = jest.fn(() => this.heldAtRefresh.push(this.isHeld()));
          this.heldAtRefresh = [];
          seasonal = this;
        }
      },
    }));
    await harness.load({
      config,
      shellHtml,
      uiUtils: { suspendSeasonalColors: jest.fn() },
    });
  };

  warmUpRenderer(
    () => loadRenderer(freshConfig()),
    () => harness.cleanup()
  );
  afterEach(() => {
    harness.cleanup();
    jest.dontMock('../../src/seasonal-effects.js');
  });

  it('holds it over the welcome steps of a fresh profile', async () => {
    await loadRenderer(freshConfig());

    expect(document.body.classList.contains('first-run-active')).toBe(true);
    expect(seasonal.isHeld()).toBe(true);
  });

  it('holds it over a connected dashboard that has no tile yet', async () => {
    await loadRenderer(connected(emptyPage()));

    expect(document.body.classList.contains('first-run-active')).toBe(false);
    expect(seasonal.isHeld()).toBe(true);
  });

  it('lets it in, and asks for it at once, when the first tile arrives', async () => {
    await loadRenderer(connected(emptyPage()));
    seasonal.refresh.mockClear();

    // A tile added to the page: the saved config echoes back with it.
    triggerMockEvent('configUpdated', connected(firstPage()));
    await flushAsync();

    expect(seasonal.isHeld()).toBe(false);
    expect(seasonal.refresh).toHaveBeenCalled();
  });

  it('does not hold it for a setup that already has its pages', async () => {
    await loadRenderer(connected(firstPage()));

    expect(seasonal.isHeld()).toBe(false);
  });

  it('holds it again while the wizard is back over an existing setup, and asks when it shows', async () => {
    await loadRenderer(connected(firstPage()));
    seasonal.heldAtRefresh.length = 0;

    // Settings saved with the address and token emptied: the wizard comes back.
    triggerMockEvent('configUpdated', { ...freshConfig(), customTabs: firstPage() });
    await flushAsync();

    expect(document.body.classList.contains('first-run-active')).toBe(true);
    expect(seasonal.isHeld()).toBe(true);
    // The config arrives before the wizard shows, so the last word has to come after it has.
    expect(seasonal.heldAtRefresh.at(-1)).toBe(true);
  });

  it('lets it in, and asks for it, when the wizard closes onto pages that are already there', async () => {
    await loadRenderer({ ...freshConfig(), customTabs: firstPage() });
    expect(seasonal.isHeld()).toBe(true);
    seasonal.heldAtRefresh.length = 0;

    // Signed in again from Settings: the wizard goes, and the tiles were never gone.
    triggerMockEvent('configUpdated', connected(firstPage()));
    await flushAsync();

    expect(document.body.classList.contains('first-run-active')).toBe(false);
    expect(seasonal.heldAtRefresh.at(-1)).toBe(false);
  });

  it('keeps holding it through the "Full settings" detour, which the wizard comes back from', async () => {
    await loadRenderer(
      { ...freshConfig(), customTabs: firstPage() },
      '<main class="widget-content"></main><div id="settings-modal" class="hidden"><input id="ha-url" value="" /></div>'
    );
    seasonal.heldAtRefresh.length = 0;

    Array.from(document.querySelectorAll('#first-run-onboarding button'))
      .find((button) => button.textContent === 'Full settings')
      .click();
    await flushAsync();

    // The wizard is out of the way and the pages have tiles, but setup is not over.
    expect(document.body.classList.contains('first-run-active')).toBe(false);
    expect(seasonal.heldAtRefresh.length).toBeGreaterThan(0);
    expect(seasonal.heldAtRefresh).not.toContain(false);
    expect(seasonal.isHeld()).toBe(true);
  });
});
