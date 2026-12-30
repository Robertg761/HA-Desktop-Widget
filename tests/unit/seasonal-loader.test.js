jest.mock('../../src/logger.js', () => ({ error: jest.fn() }));
const { createSeasonalLoader } = require('../../src/seasonal-loader.js');

describe('loading seasonal scenes', () => {
  const matchMedia = window.matchMedia;
  let load, apply, motion, forced;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 6, 15, 12));
    motion = new EventTarget();
    forced = new EventTarget();
    window.matchMedia = (query) => (query.includes('motion') ? motion : forced);
    apply = jest.fn();
    load = jest.fn(async () => ({ SeasonalEffectsManager: jest.fn(() => ({ apply })) }));
  });

  afterEach(() => {
    jest.useRealTimers();
    window.matchMedia = matchMedia;
  });

  const preview = () => ({ seasonal: { show: 'halloween', showUntil: Date.now() + 600000 } });

  it('waits for an eligible holiday, including changes while the widget stays open', async () => {
    const loader = createSeasonalLoader(() => false, load);
    loader.apply({});
    expect(load).not.toHaveBeenCalled();
    jest.setSystemTime(new Date(2026, 9, 31, 12));
    loader.apply({ highContrast: true });
    motion.matches = true;
    loader.apply({});
    motion.matches = false;
    forced.matches = true;
    await jest.advanceTimersByTimeAsync(600000);
    expect(load).not.toHaveBeenCalled();
    forced.matches = false;
    await jest.advanceTimersByTimeAsync(600000);
    expect(load).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith({});
    expect(jest.getTimerCount()).toBe(0);
  });

  it('shares an import, discards a cancelled preview and retries after failure', async () => {
    const loader = createSeasonalLoader(() => true, load);
    const first = loader.apply(preview());
    loader.apply(preview());
    loader.apply({ seasonal: { enabled: false } });
    await first;
    expect(load).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
    load.mockRejectedValueOnce(new Error('chunk unavailable'));
    await loader.apply(preview());
    const latest = preview();
    await loader.apply(latest);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(latest);
  });
});
