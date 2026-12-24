import { useEffect } from 'react';
import type { Game } from '../api/types';

/** The server decides at tip-off, so give its clock a moment. */
const MARGIN_MS = 1000;
/** Longer timers overflow and fire at once. */
const LONGEST_MS = 2 ** 31 - 1;

/**
 * Asks the server once when a game on the page reaches its tip-off. If this clock is ahead and the
 * game is still open, that is not asked again here: only the slow refresh goes on.
 */
export function useTipoffRefresh(refresh: () => Promise<void>, games: Game[] | undefined) {
  // Text, so that a refresh with the same times doesn't start over.
  const tipoffs = games
    ?.filter(({ status }) => status === 'scheduled')
    .map(({ tipoff_at }) => tipoff_at)
    .join(' ');

  useEffect(() => {
    if (!tipoffs) return;
    const times = new Set(tipoffs.split(' ').map((tipoff) => Date.parse(tipoff) + MARGIN_MS));
    const timers = [...times]
      .map((time) => time - Date.now())
      .filter((wait) => wait > 0 && wait <= LONGEST_MS)
      .map((wait) =>
        setTimeout(() => {
          // A hidden tab refreshes when it is shown again.
          if (document.visibilityState === 'visible') void refresh();
        }, wait),
      );
    return () => timers.forEach(clearTimeout);
  }, [refresh, tipoffs]);
}
