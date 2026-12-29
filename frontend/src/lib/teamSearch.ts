import type { TeamSummary } from '../api/types';

export const NO_TEAM = 'No team matches. Try a city, a nickname or letters like NY.';

const wordsOf = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

/** Whether there is anything to search for. */
export function isSearch(query: string): boolean {
  return wordsOf(query).length > 0;
}

/** Every word must be somewhere in the name or the letters, in any order. All teams without a word. */
export function findTeams<T extends TeamSummary>(teams: T[], query: string): T[] {
  const words = wordsOf(query);
  return teams.filter(({ name, abbreviation }) => {
    const text = `${name} ${abbreviation}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/**
 * For a short list: first the teams where every word starts the letters or a word of the name, so "la" finds
 * the Lakers before Atlanta. By name in both groups.
 */
export function bestFirst<T extends TeamSummary>(teams: T[], query: string): T[] {
  const words = wordsOf(query);
  const isGood = ({ name, abbreviation }: T) => {
    const starts = wordsOf(`${name} ${abbreviation}`);
    return words.every((word) => starts.some((start) => start.startsWith(word)));
  };
  return teams.toSorted(
    (a, b) => Number(isGood(b)) - Number(isGood(a)) || a.name.localeCompare(b.name),
  );
}
