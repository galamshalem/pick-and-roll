import { useCallback, useEffect, useState } from 'react';
import { closeTradeNews, getTradeNews, isSending } from '../api/client';
import type { Trade } from '../api/types';
import { useLoad } from './useLoad';
import { useVisibleRefresh } from './useVisibleRefresh';

const REFRESH_MS = 5 * 60_000;
const LOOK_MS = 400;

const TEXT_FIELD =
  'textarea, select, [contenteditable], input:not([type=radio], [type=checkbox], [type=button], [type=submit])';

/** Whether a window would interrupt somebody: another window, something on its way, or typing. */
function isBusy(): boolean {
  const active = document.activeElement;
  return (
    isSending() ||
    document.querySelector('dialog[open]') !== null ||
    // The matches of a search are part of it.
    (active?.matches(TEXT_FIELD) ?? false) ||
    Boolean(active?.closest('search'))
  );
}

/** Another player makes a trade news again. */
const keyOf = ({ id, version }: Trade) => `${id} ${version}`;

/** Trades for the window that opens by itself. Every problem only means that there is no news. */
export function useTradeNews() {
  const { data, refresh } = useLoad(getTradeNews);
  useVisibleRefresh(refresh, REFRESH_MS);

  /** What the window shows. It stays the same while it is open. */
  const [shown, setShown] = useState<Trade[] | null>(null);
  // Not twice in one visit, also when the server didn't hear of it.
  const [seen, setSeen] = useState<ReadonlySet<string>>(new Set());
  // A trade that came while the window was open waits for the next answer. Another window at the
  // press of the X would look as if it hadn't worked.
  const [doneWith, setDoneWith] = useState<typeof data>();

  useEffect(() => {
    if (shown || !data || data === doneWith) return;
    const news = data.trades.filter((trade) => !seen.has(keyOf(trade)));
    if (news.length === 0) return;
    let wasFree = false;
    const timer = setInterval(() => {
      // Twice in a row: between two fields there is a moment without either.
      const isFree = !isBusy();
      if (isFree && wasFree) setShown(news);
      wasFree = isFree;
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [data, doneWith, seen, shown]);

  const hide = useCallback(() => {
    setSeen((before) => new Set([...before, ...(shown ?? []).map(keyOf)]));
    setDoneWith(data);
    setShown(null);
  }, [shown, data]);

  /** Only the X tells the server. */
  const confirm = useCallback(() => {
    // It comes back at the next visit then.
    if (shown) closeTradeNews(shown).catch(() => {});
  }, [shown]);

  return { shown, hide, confirm };
}
