import { useCallback } from 'react';
import { listGames } from '../api/client';
import type { Game } from '../api/types';
import { useLoad } from './useLoad';
import { useVisibleRefresh } from './useVisibleRefresh';

export const REFRESH_MS = 30_000;

/** The games of one day (null = the server's today), refreshed while something is happening. */
export function useGameDay(date: string | null) {
  const load = useCallback((signal: AbortSignal) => listGames(date, signal), [date]);
  const { data: day, error, refresh, update, cancelRefresh } = useLoad(load);
  const games = day?.games;

  const isDue = useCallback(() => games !== undefined && isMoving(games), [games]);
  useVisibleRefresh(refresh, REFRESH_MS, isDue);

  const replaceGame = useCallback(
    (game: Game) => {
      if (games?.some(({ id }) => id === game.id)) cancelRefresh();
      update((before) => ({
        ...before,
        games: before.games.map((other) => (other.id === game.id ? game : other)),
      }));
    },
    [games, update, cancelRefresh],
  );

  return { day, error, refresh, replaceGame };
}

/** Live, or due to have started. */
function isMoving(games: Game[]): boolean {
  return games.some(
    ({ status, tipoff_at }) =>
      status === 'live' || (status === 'scheduled' && Date.parse(tipoff_at) <= Date.now()),
  );
}
