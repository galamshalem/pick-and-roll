import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';
import { listMyPicks } from '../api/client';
import { useLoad } from './useLoad';

export const PAGE_SIZE = 20;

/** The page of my picks that `?page=` asks for, all of them or only those that earned points. */
export function usePicksPage(earned: boolean) {
  const [params] = useSearchParams();
  const page = Math.max(1, Math.min(1_000_000, Math.trunc(Number(params.get('page'))) || 1));
  const offset = (page - 1) * PAGE_SIZE;
  const load = useCallback(
    (signal: AbortSignal) => listMyPicks({ limit: PAGE_SIZE, offset, earned }, signal),
    [offset, earned],
  );
  const { data, error, refresh } = useLoad(load);
  // The totals are about all pages, so they stay while another page loads.
  const [lastPage, setLastPage] = useState(data);
  if (data && data !== lastPage) setLastPage(data);
  return { page, data, summary: data ?? lastPage, error, refresh };
}
