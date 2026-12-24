// Pages opened from a game or a team page remember where, so they can offer the way back.
// The place travels in the router's state, which the browser keeps across reloads.
import type { MouseEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { Game } from '../api/types';

export interface Place {
  path: string;
  label: string;
}

export interface WayBackState {
  fromGame?: Place;
  fromTeam?: Place;
}

export function gameAnchor(gameId: string): string {
  return `game-${gameId}`;
}

/** Router state may come from an older version of the app, so check it. */
export function readWayBack(state: unknown): WayBackState {
  const found = (typeof state === 'object' && state !== null ? state : {}) as Record<
    keyof WayBackState,
    unknown
  >;
  return { fromGame: readPlace(found.fromGame), fromTeam: readPlace(found.fromTeam) };
}

function readPlace(value: unknown): Place | undefined {
  const place = value as Partial<Place> | null | undefined;
  return typeof place?.path === 'string' && typeof place.label === 'string'
    ? { path: place.path, label: place.label }
    : undefined;
}

/** The address of a day. Today has the plain one. */
export function dayPath(date: string, today: string | null): string {
  return date === today ? '/' : `/?date=${date}`;
}

export function gamePath({ id }: Game): string {
  return `/games/${encodeURIComponent(id)}`;
}

/** Props for a link on a game page that leads to a page with a way back to the game. */
export function fromGame(game: Game): { state: WayBackState } {
  const between = game.neutral_site ? 'vs' : 'at';
  const label = `${game.away.abbreviation} ${between} ${game.home.abbreviation}`;
  return { state: { fromGame: { path: gamePath(game), label } } };
}

/** Props for the box of a game, which is also the place to come back to. */
export function useLinkToGame(game: Game) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const id = gameAnchor(game.id);

  return {
    id,
    to: gamePath(game),
    // Mark this box in the page's own history entry, so the browser's Back button finds it too.
    onClick: (event: MouseEvent) => {
      const opensElsewhere = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
      if (event.button === 0 && !opensElsewhere) {
        void navigate(`${pathname}${search}#${id}`, { replace: true });
      }
    },
  };
}
