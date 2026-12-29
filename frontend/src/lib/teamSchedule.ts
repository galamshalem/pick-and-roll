import type { Game } from '../api/types';
import { MONTHS, yearOf } from './dates';

const HOUR_MS = 60 * 60_000;

/**
 * Whether a game belongs to the earlier ones: it is final, or its evening is over. So tonight's postponed
 * game is still among the coming ones, and one that never got a result doesn't stay at their top.
 */
export function isEarlier(game: Game, now: number): boolean {
  if (game.status === 'final') return true;
  const hours = game.status === 'live' ? 24 : 6;
  return Date.parse(game.tipoff_at) < now - hours * HOUR_MS;
}

/** Coming games with the nearest first, earlier ones with the newest first. */
export function splitSchedule(games: Game[], now: number) {
  return {
    coming: games.filter((game) => !isEarlier(game, now)),
    earlier: games.filter((game) => isEarlier(game, now)).reverse(),
  };
}

export interface Month {
  /** For example 2026-12. */
  key: string;
  name: string;
  games: Game[];
}

/** By the date of the game day, in the order of the games. */
export function byMonth(games: Game[]): Month[] {
  const months = new Map<string, Month>();
  for (const game of games) {
    const key = game.date.slice(0, 7);
    const name = `${MONTHS[Number(key.slice(5)) - 1]} ${yearOf(key)}`;
    const month = months.get(key) ?? { key, name, games: [] };
    month.games.push(game);
    months.set(key, month);
  }
  return [...months.values()];
}
