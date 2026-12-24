import { rosterOf } from '../../mock/rosters';
import { sortPlayers, summarize } from './roster';

const { players } = rosterOf('GS', Date.now());
const names = (stat: 'points' | 'three_point_pct', direction: 'asc' | 'desc') =>
  sortPlayers(players, stat, direction).map(({ name }) => name);

it('keeps players without stats last in both directions', () => {
  for (const direction of ['asc', 'desc'] as const) {
    expect(names('points', direction).slice(-2)).toEqual(['Pavel Zima', 'Desmond Bright']);
  }
  expect(names('points', 'desc')[0]).toBe('Marcus Vale');
  expect(names('points', 'asc')[0]).toBe('Will Hart');
});

it('puts a missing percentage after every number, never at zero', () => {
  for (const direction of ['asc', 'desc'] as const) {
    expect(names('three_point_pct', direction).slice(-4)).toEqual([
      "R.J. D'Arville",
      'Will Hart',
      'Pavel Zima',
      'Desmond Bright',
    ]);
  }
});

it('sums up who is missing', () => {
  expect(summarize(players)).toBe('3 out, 1 questionable, 1 unknown');
  expect(summarize(players.filter(({ availability }) => availability.status === 'available'))).toBe(
    'Nobody listed as out or questionable',
  );
});
