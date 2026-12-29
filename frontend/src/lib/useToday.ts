import { useEffect } from 'react';
import { listGames } from '../api/client';
import { useLayout } from '../components/useLayout';

/**
 * The server's today. A page that was opened directly has to ask for it, because the browser's own
 * date may differ. Null until it is known. A page that finds out by itself doesn't need the question.
 */
export function useToday(isNeeded = true): string | null {
  const { today, setToday } = useLayout();
  const isKnown = today !== null;
  useEffect(() => {
    if (isKnown || !isNeeded) return;
    const controller = new AbortController();
    listGames(null, controller.signal).then(
      ({ date }) => setToday(date),
      () => {}, // Not worth a message: the way back works without it.
    );
    return () => controller.abort();
  }, [isKnown, isNeeded, setToday]);
  return today;
}
