import { reducedMotionQuery } from './motion.js';
import { normalizeSeasonalSettings, resolveSeasonalHoliday } from './seasonal-calendar.js';
import log from './logger.js';

// Until a scene is needed, watch the same clock and media preferences as the manager.
// After first use the manager owns those listeners and handles subsequent changes itself.
export function createSeasonalLoader(isHeld, load = () => import('./seasonal-effects.js')) {
  const motion = reducedMotionQuery();
  const forced = window.matchMedia?.('(forced-colors: active)');
  let ui;
  let manager;
  let pending;

  function active() {
    if (!ui || forced?.matches) return false;
    if (!resolveSeasonalHoliday(ui, { reducedMotion: motion?.matches })) return false;
    return normalizeSeasonalSettings(ui.seasonal).show !== 'auto' || !isHeld();
  }

  function refresh() {
    if (manager) return manager.refresh();
    if (!active()) return;
    pending ??= load()
      .then(({ SeasonalEffectsManager }) => {
        // A preview can end, or a new config arrive, while the chunk is in flight.
        if (!active()) return;
        manager = new SeasonalEffectsManager('seasonal-effects-canvas', { isHeld });
        clearInterval(timer);
        motion?.removeEventListener?.('change', refresh);
        forced?.removeEventListener?.('change', refresh);
        manager.apply(ui);
      })
      .catch((error) => log.error('Failed to initialize seasonal themes:', error))
      .finally(() => {
        pending = null;
      });
    return pending;
  }

  const timer = setInterval(refresh, 10 * 60 * 1000);
  motion?.addEventListener?.('change', refresh);
  forced?.addEventListener?.('change', refresh);
  return {
    isHeld,
    refresh,
    apply(next) {
      ui = next;
      if (manager) return manager.apply(ui);
      return refresh();
    },
  };
}
