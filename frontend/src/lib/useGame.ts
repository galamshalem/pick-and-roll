import { useCallback } from 'react';
import { getGame } from '../api/client';
import type { Game } from '../api/types';
import { FORECAST_REFRESH_MS, isMoving, isRevealed, REFRESH_MS } from './game';
import { useLoad } from './useLoad';
import { useTipoffRefresh } from './useTipoffRefresh';
import { useVisibleRefresh, useVisibleTimer } from './useVisibleRefresh';

/** One game, refreshed while it is live or due, and while a pick waits for the bot's forecast. */
export function useGame(gameId: string) {
  const load = useCallback((signal: AbortSignal) => getGame(gameId, signal), [gameId]);
  const { data: game, error, refresh, update, cancelRefresh } = useLoad(load);

  const isDue = useCallback(() => game !== undefined && isMoving(game), [game]);
  useVisibleRefresh(refresh, REFRESH_MS, isDue);
  useTipoffRefresh(refresh, game && [game]);

  const isWaiting = useCallback(() => game !== undefined && awaitsForecast(game), [game]);
  useVisibleTimer(refresh, FORECAST_REFRESH_MS, isWaiting);

  const replaceGame = useCallback(
    (fresh: Game) => {
      cancelRefresh();
      update(() => fresh);
    },
    [cancelRefresh, update],
  );

  return { game, error, refresh, replaceGame };
}

/** After tip-off the bot picks no more. */
function awaitsForecast(game: Game): boolean {
  const { status, pick, bot } = game;
  return status === 'scheduled' && pick !== null && bot === null && !isRevealed(game);
}
