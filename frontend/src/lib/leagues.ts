// The rules of the league forms, as in openapi.yaml, and the words of the table.
import type { Game, LeaguePick, Side, Standings } from '../api/types';
import { lengthOf } from './credentials';

export function leagueNameProblem(name: string): string | undefined {
  if (name === '') return 'Give the league a name.';
  if (lengthOf(name) > 50) return 'Use at most 50 characters.';
  return undefined;
}

export function inviteCodeProblem(code: string): string | undefined {
  if (code === '') return 'Enter the code a friend sent you.';
  if (lengthOf(code) > 20) return 'That is too long. A code has 8 letters and digits.';
  return undefined;
}

export function countPeople(count: number): string {
  return count === 1 ? '1 person' : `${count} people`;
}

export const alreadyGone = (name: string) => `“${name}” was already gone from your leagues.`;

/** Router state for the list of leagues, after leaving or deleting one. */
export const goneMessage = (message: string) => ({ goneMessage: message });

export function readGoneMessage(state: unknown): string | null {
  const message = (state as Partial<ReturnType<typeof goneMessage>> | null)?.goneMessage;
  return typeof message === 'string' ? message : null;
}

/** Whether any pick in the table is finished. */
export function hasResults({ rows }: Standings): boolean {
  return rows.some(({ record }) => record.correct + record.wrong > 0);
}

/** Others who picked the game, by team. Somebody in several of my leagues is there once. */
export function friendsByTeam(leagues: LeaguePick[][], me: string): Record<Side, string[]> {
  const sides = new Map(leagues.flat().map(({ username, side }) => [username, side]));
  sides.delete(me);
  const names = [...sides.keys()].sort((a, b) => a.localeCompare(b));
  return {
    away: names.filter((name) => sides.get(name) === 'away'),
    home: names.filter((name) => sides.get(name) === 'home'),
  };
}

/** Friends' picks are secret until the game is on, and the server refuses to tell before. */
export function mayShowFriends({ status }: Game): boolean {
  return status === 'live' || status === 'final';
}
