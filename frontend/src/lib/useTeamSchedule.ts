import { useCallback } from 'react';
import { listTeamGames } from '../api/client';
import { isMoving, REFRESH_MS } from './game';
import { isEarlier } from './teamSchedule';
import { useLoad } from './useLoad';
import { useTipoffRefresh } from './useTipoffRefresh';
import { useVisibleRefresh } from './useVisibleRefresh';

/** All games of a team, refreshed like a day while one is live or due. */
export function useTeamSchedule(teamId: string) {
  const load = useCallback((signal: AbortSignal) => listTeamGames(teamId, signal), [teamId]);
  const { data: schedule, error, refresh } = useLoad(load);
  const games = schedule?.games;

  // Without the earlier ones: a game that never got a result would keep the page busy all season.
  const isDue = useCallback(
    () => games?.some((game) => isMoving(game) && !isEarlier(game, Date.now())) ?? false,
    [games],
  );
  useVisibleRefresh(refresh, REFRESH_MS, isDue);
  useTipoffRefresh(refresh, games);

  return { schedule, error, refresh };
}
