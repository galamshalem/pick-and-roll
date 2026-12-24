import { useCallback } from 'react';
import { listGames } from '../api/client';
import { isMoving, REFRESH_MS } from './game';
import { useLoad } from './useLoad';
import { useTipoffRefresh } from './useTipoffRefresh';
import { useVisibleRefresh } from './useVisibleRefresh';

/** The games of one day (null = the server's today), refreshed while one is live or due. */
export function useGameDay(date: string | null) {
  const load = useCallback((signal: AbortSignal) => listGames(date, signal), [date]);
  const { data: day, error, refresh } = useLoad(load);
  const games = day?.games;

  const isDue = useCallback(() => games?.some(isMoving) ?? false, [games]);
  useVisibleRefresh(refresh, REFRESH_MS, isDue);
  useTipoffRefresh(refresh, games);

  return { day, error, refresh };
}
