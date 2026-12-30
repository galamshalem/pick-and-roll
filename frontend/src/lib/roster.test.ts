import { rosterOf } from '../../mock/rosters';
import { absenceLines, sortPlayers, summarize } from './roster';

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

it.each([
  [15, '2026-11-24', '2026-11-22', ['Missed 15 games since Nov 24', 'Last played Nov 22']],
  [1, '2027-01-01', '2026-12-31', ['Missed 1 game since Jan 1', 'Last played Dec 31']],
  [33, '2026-10-20', null, ["Missed 33 games, hasn't played this season"]],
  [1, '2026-10-20', null, ["Missed 1 game, hasn't played this season"]],
  [0, null, '2026-12-23', ["Hasn't missed a game yet"]],
  [0, null, null, ["Hasn't played this season"]],
])(
  'says how long somebody is out: %i games since %s',
  (games_missed, since, last_played, lines) => {
    expect(absenceLines({ games_missed, since, last_played })).toEqual(lines);
  },
);
