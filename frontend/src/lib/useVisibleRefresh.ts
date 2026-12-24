import { useEffect } from 'react';

/** Refreshes now and then while the tab is visible. `isDue` must be stable (useCallback). */
export function useVisibleTimer(
  refresh: () => Promise<void>,
  everyMs: number,
  isDue?: () => boolean,
) {
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && (isDue?.() ?? true)) void refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [refresh, everyMs, isDue]);
}

/** The same, and also at once when the user comes back to the tab. */
export function useVisibleRefresh(
  refresh: () => Promise<void>,
  everyMs: number,
  isDue?: () => boolean,
) {
  useVisibleTimer(refresh, everyMs, isDue);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);
}
