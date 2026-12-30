import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { getRecap } from '../api/client';
import type { Recap } from '../api/types';
import { isMoving } from './game';
import { useLoad } from './useLoad';
import { useTipoffRefresh } from './useTipoffRefresh';
import { useVisibleRefresh, useVisibleTimer } from './useVisibleRefresh';

const REFRESH_MS = 60_000;
/** For a tab that stays open overnight. */
const NEW_DAY_MS = 10 * 60_000;

/**
 * The recap of a day (null = the newest one). The last day stays while the next one loads. Refreshed while
 * a game is on, or is over and still without its details, and now and then while there may be a newer day.
 */
export function useRecap(date: string | null) {
  const load = useCallback((signal: AbortSignal) => getRecap(date, signal), [date]);
  const { data, error, refresh } = useLoad(load);
  const [kept, setKept] = useState<Recap>();
  if (data && data !== kept) setKept(data);

  const isDue = useCallback(
    () =>
      data?.games.some(
        ({ game, details }) => isMoving(game) || (game.status === 'final' && details === null),
      ) ?? false,
    [data],
  );
  useVisibleRefresh(refresh, REFRESH_MS, isDue);
  useTipoffRefresh(
    refresh,
    data?.games.map(({ game }) => game),
  );

  const isNewest = date === null || data?.next_date === null;
  useVisibleTimer(
    refresh,
    NEW_DAY_MS,
    useCallback(() => isNewest, [isNewest]),
  );

  // Recap in the menu, pressed on the newest day: the address stays, but somebody wants to know.
  const { key, hash } = useLocation();
  const visit = useRef({ key, date });
  useEffect(() => {
    const { key: lastKey, date: lastDate } = visit.current;
    visit.current = { key, date };
    // Another day is loaded anyway, and a # is only a marked place.
    if (key !== lastKey && date === lastDate && date === null && hash === '') void refresh();
  }, [key, hash, date, refresh]);

  return {
    /** Another day than the one asked for while `isLoading`. */
    recap: data ?? (error === null ? kept : undefined),
    isLoading: !data && error === null,
    error,
    refresh,
  };
}
