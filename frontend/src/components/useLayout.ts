import { useOutletContext } from 'react-router';
import type { Side } from '../api/types';

export interface LayoutContext {
  /** Teams chosen but not locked, by game id. Kept here so they survive changing page. */
  choices: Readonly<Record<string, Side>>;
  choose: (gameId: string, side: Side) => void;
  /** The last date the server called today, so stepping back to it uses the plain URL. */
  today: string | null;
  setToday: (date: string) => void;
  /** Logging out is under way. */
  leaving: boolean;
  /** Logs out, or says at the top of the page why that failed. */
  leave: () => Promise<void>;
}

export function useLayout(): LayoutContext {
  return useOutletContext<LayoutContext>();
}
