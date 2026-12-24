// A team page opened from a game card remembers the card, so it can offer the way back.
import type { Game } from '../api/types';

export interface FromGame {
  path: string;
  label: string;
}

export function gameAnchor(gameId: string): string {
  return `game-${gameId}`;
}

/** `page` is the address of the day the card is on. */
export function fromGame(game: Game, page: string): FromGame {
  const between = game.neutral_site ? 'vs' : 'at';
  return {
    path: `${page}#${gameAnchor(game.id)}`,
    label: `${game.away.abbreviation} ${between} ${game.home.abbreviation}`,
  };
}

/** Router state is kept by the browser between versions of the app, so check it. */
export function readFromGame(state: unknown): FromGame | null {
  const found = (state as { fromGame?: Partial<FromGame> } | null)?.fromGame;
  return typeof found?.path === 'string' && typeof found.label === 'string'
    ? { path: found.path, label: found.label }
    : null;
}
