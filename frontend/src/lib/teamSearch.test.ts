import type { TeamSummary } from '../api/types';
import { bestFirst, findTeams } from './teamSearch';

const team = (abbreviation: string, name: string) => ({ abbreviation, name }) as TeamSummary;
// In the order of some standings.
const TEAMS = [
  team('CLE', 'Cleveland Cavaliers'),
  team('PHI', 'Philadelphia 76ers'),
  team('ATL', 'Atlanta Hawks'),
  team('LAL', 'Los Angeles Lakers'),
  team('POR', 'Portland Trail Blazers'),
  team('LAC', 'LA Clippers'),
  team('NY', 'New York Knicks'),
  team('BKN', 'Brooklyn Nets'),
];
const search = (query: string, teams = TEAMS) =>
  bestFirst(findTeams(teams, query), query).map(({ abbreviation }) => abbreviation);

it('puts teams first that start with the search, whatever the standings say', () => {
  const expected = ['LAC', 'LAL', 'ATL', 'CLE', 'PHI', 'POR'];
  expect(search('la')).toEqual(expected);
  expect(search('la', TEAMS.toReversed())).toEqual(expected);
});

it('looks at every word, in the letters and in the name', () => {
  expect(search('ang la')).toEqual(['LAL']);
  expect(search('bk')).toEqual(['BKN']);
  // "ne" starts a word of both; "ne k" only of the Knicks, but the Nets have a k too.
  expect(search('ne')).toEqual(['BKN', 'NY']);
  expect(search('ne k')).toEqual(['NY', 'BKN']);
});
