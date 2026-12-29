import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { listGames } from '../api/client';
import { easternDate } from './dates';

const CHECK_MS = 30_000;
/** The date in New York has changed by this clock, so the server's has too, or will in a moment. */
const ASK_AGAIN_MOVED_MS = 60_000;
/** This clock may be wrong. */
const ASK_AGAIN_MS = 10 * 60_000;

/**
 * The last date the server called today. It changes while a tab is open, so the server is asked again
 * when that may have happened: now and then, on another page, and when the tab is shown again.
 */
export function useServerToday() {
  const [today, setDate] = useState<string | null>(null);
  const askedAt = useRef(0);
  const { key } = useLocation();

  const setToday = useCallback((date: string) => {
    askedAt.current = Date.now();
    setDate(date);
  }, []);

  const renew = useCallback(() => {
    // The first time is up to the page that needs it.
    if (today === null || document.visibilityState !== 'visible') return;
    const now = Date.now();
    const wait = easternDate(now) === today ? ASK_AGAIN_MS : ASK_AGAIN_MOVED_MS;
    if (now - askedAt.current < wait) return;
    askedAt.current = now;
    listGames(null).then(
      ({ date }) => setToday(date),
      () => {}, // The next check asks again.
    );
  }, [today, setToday]);

  useEffect(renew, [renew, key]);
  useEffect(() => {
    const timer = setInterval(renew, CHECK_MS);
    document.addEventListener('visibilitychange', renew);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', renew);
    };
  }, [renew]);

  return { today, setToday };
}
