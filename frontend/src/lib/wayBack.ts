// Pages opened from a game or a team page remember where, so they can offer the way back.
// The place travels in the router's state, which the browser keeps across reloads.
import { useEffect, useRef, type MouseEvent } from 'react';
import { useLocation, useNavigate } from 'react-router';
import type { Game } from '../api/types';

export interface Place {
  path: string;
  label: string;
  /** For a game: the list it was opened from, which its own way back leads to. */
  from?: Place;
}

export interface WayBackState {
  /** On a game or player page: the list it was opened from, when that isn't its day or team. */
  fromList?: Place;
  /** A game, or My stats. */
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
  return {
    fromList: readPlace(found.fromList),
    fromGame: readPlace(found.fromGame),
    fromTeam: readPlace(found.fromTeam),
  };
}

function readPlace(value: unknown): Place | undefined {
  const place = value as Partial<Place> | null | undefined;
  return typeof place?.path === 'string' && typeof place.label === 'string'
    ? { path: place.path, label: place.label, from: readPlace(place.from) }
    : undefined;
}

/** The address of a game's day, for the way back. Today has the plain one. */
export function dayPath(date: string, today: string | null): string {
  return date === today ? '/' : `/?date=${date}`;
}

/** The games of one team, on Vote. */
export function schedulePath(teamId: string): string {
  return `/?team=${encodeURIComponent(teamId)}`;
}

export function recapPath(date: string): string {
  return `/recap?date=${date}`;
}

export function gamePath({ id }: Game): string {
  return `/games/${encodeURIComponent(id)}`;
}

/** Props for a link on a game page that leads to a page with a way back to the game. */
export function useFromGame(game: Game): { state: WayBackState } {
  const { fromList } = readWayBack(useLocation().state);
  const between = game.neutral_site ? 'vs' : 'at';
  const label = `${game.away.abbreviation} ${between} ${game.home.abbreviation}`;
  return { state: { fromGame: { path: gamePath(game), label, from: fromList } } };
}

/** For the link to a team on My stats. A team page treats every such place alike. */
export const FROM_STATS: WayBackState = { fromGame: { path: '/stats', label: 'My stats' } };

export function leagueAnchor(leagueId: number): string {
  return `league-${leagueId}`;
}

export function leaguePath(leagueId: number): string {
  return `/leagues/${leagueId}`;
}

export function playerAnchor(playerId: string): string {
  return `player-${playerId}`;
}

export function playerPath(playerId: string): string {
  return `/players/${encodeURIComponent(playerId)}`;
}

/**
 * Click handlers for links that are also the place to come back to. They mark the link in the
 * page's own history entry, so the browser's Back button finds it too.
 */
export function useMarkPlace() {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  return (id: string) => (event: MouseEvent) => {
    const opensElsewhere = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (event.button === 0 && !opensElsewhere) {
      void navigate(`${pathname}${search}#${id}`, { replace: true, state: state as unknown });
    }
  };
}

/** Coming back to a page with a #place: goes to that link once, when the page `isReady`. */
export function useReturnToPlace(isReady: boolean) {
  const { hash, key } = useLocation();
  const handledKey = useRef<string | null>(null);
  useEffect(() => {
    if (!isReady || !hash || handledKey.current === key) return;
    handledKey.current = key;
    const place = document.getElementById(hash.slice(1));
    place?.focus({ preventScroll: true });
    place?.scrollIntoView({ block: 'center' });
  }, [isReady, hash, key]);
}

/**
 * Props for the box of a game, which is also the place to come back to. `list` names a list that isn't
 * the game's day, so that the game leads back to it.
 */
export function useLinkToGame(game: Game, list?: string) {
  const { pathname, search } = useLocation();
  const markPlace = useMarkPlace();
  const id = gameAnchor(game.id);
  const state: WayBackState | undefined = list
    ? { fromList: { path: `${pathname}${search}#${id}`, label: list } }
    : undefined;
  return { id, to: gamePath(game), state, onClick: markPlace(id) };
}

/**
 * Props for the links on the recap of a day, which are also the places to come back to. The way back has the
 * date: without one the page may be another day by then.
 */
export function useLinkFromRecap(date: string) {
  const markPlace = useMarkPlace();
  return (id: string, to: string) => {
    const state: WayBackState = { fromList: { path: `${recapPath(date)}#${id}`, label: 'Recap' } };
    return { id, to, state, onClick: markPlace(id) };
  };
}
