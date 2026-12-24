// Pages opened from a game card or a team page remember where, so they can offer the way back.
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

/** Props for a link on a game card that leads away from the page and should lead back to it. */
export function useLinkFromGame(game: Game) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const between = game.neutral_site ? 'vs' : 'at';
  const fromGame: Place = {
    path: `${pathname}${search}#${gameAnchor(game.id)}`,
    label: `${game.away.abbreviation} ${between} ${game.home.abbreviation}`,
  };

  return {
    state: { fromGame } satisfies WayBackState,
    // Mark this card in the page's own history entry, so the browser's Back button finds it too.
    onClick: (event: MouseEvent) => {
      const opensElsewhere = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
      if (event.button === 0 && !opensElsewhere) void navigate(fromGame.path, { replace: true });
    },
  };
}
