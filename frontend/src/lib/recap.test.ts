import type { Game, GameEvent, GameRecap, Recap } from '../api/types';
import { eventLines, isLatest, myDay, statLine } from './recap';

const game = {
  home: { name: 'Detroit Pistons' },
  away: { name: 'Indiana Pacers' },
} as Game;
const player = (name: string) => ({ id: '1', name, photo_url: '', has_page: true });
const event = (kind: GameEvent['kind'], rest: Partial<GameEvent> = {}): GameEvent => ({
  kind,
  side: 'away',
  player: null,
  period: null,
  clock: null,
  body_part: null,
  points: null,
  overtimes: null,
  ...rest,
});
/** With plain spaces: the others only keep a number and its word on one line. */
const lines = (...events: GameEvent[]) =>
  eventLines(events, game).map((line) => line.replaceAll('\u00a0', ' '));

it('says what happened in short sentences', () => {
  expect(
    lines(
      event('overtime', { side: null, overtimes: 1 }),
      event('comeback', { points: 17 }),
      event('late_winner', { player: player('Kelly Oubre Jr.'), period: 4, clock: '0.8' }),
      event('injury', { player: player('John Collins'), body_part: 'left ankle' }),
      event('injury', { player: player('Ari Lund'), body_part: 'illness' }),
      event('injury', { player: player('Bo Vance') }),
      event('ejection', { player: player('Kingston Flemings'), period: 3, clock: '2:35' }),
      event('ejection', { side: 'home', period: 6, clock: '5.8' }),
      event('flagrant_foul', { player: player('Zach Edey'), period: 4, clock: '10:42' }),
    ),
  ).toEqual([
    'Overtime',
    'Indiana Pacers came back from 17 points behind',
    'Kelly Oubre Jr. scored the winning points with 0.8 seconds left',
    'John Collins left the game hurt (left ankle)',
    'Ari Lund left the game (illness)',
    'Bo Vance left the game hurt',
    'Kingston Flemings was ejected (Q3, 2:35)',
    'A coach of the Detroit Pistons was ejected (OT2, 5.8 sec)',
    'Flagrant foul by Zach Edey (Q4, 10:42)',
  ]);
});

it.each([
  [2, 'Double overtime'],
  [3, 'Triple overtime'],
  [4, '4 overtimes'],
])('counts %i overtimes', (overtimes, text) => {
  expect(lines(event('overtime', { overtimes }))).toEqual([text]);
});

it.each([
  ['1.0', 'with 1 second left'],
  ['0:04', 'with 4 seconds left'],
  ['0.0', 'at the final buzzer'],
  [null, 'in the last seconds'],
])('says how late the winning points came: %s', (clock, text) => {
  const [line] = lines(event('late_winner', { player: player('A B'), clock }));
  expect(line).toBe(`A B scored the winning points ${text}`);
});

it('puts all flagrant fouls into one sentence', () => {
  const foul = (name: string, clock: string) =>
    event('flagrant_foul', { player: player(name), period: 1, clock });
  expect(lines(foul('A', '9:00'), foul('B', '8:00'), foul('C', '7:00'))).toEqual([
    'Flagrant fouls by A (Q1, 9:00), B (Q1, 8:00) and C (Q1, 7:00)',
  ]);
});

it('leaves out what it does not understand', () => {
  expect(lines(event('streaker' as GameEvent['kind']), event('comeback'))).toEqual([]);
});

it('uses the singular for one', () => {
  const best = { player: player('A'), points: 1, rebounds: 1, assists: 0 };
  expect(statLine(best).replaceAll('\u00a0', ' ')).toBe('1 point, 1 rebound, 0 assists');
});

describe('my picks of the day', () => {
  const picked = (result: string | null, total = 0) =>
    ({ game: { pick: result && { result, points: { total } } } }) as GameRecap;

  it('counts the finished ones only', () => {
    const games = [
      picked('correct', 12),
      picked('correct', 15),
      picked('wrong'),
      picked('pending'),
      picked('void'),
      picked(null),
    ];
    expect(myDay(games)).toBe('You got 2 of 3 right, +27 points');
    expect(myDay(games.slice(2))).toBe('You got 0 of 1 right, 0 points');
    expect(myDay(games.slice(3))).toBeNull();
  });
});

it('knows the latest day by its neighbours and results', () => {
  const day = (previous_date: string | null, next_date: string | null, ...states: string[]) =>
    ({
      previous_date,
      next_date,
      games: states.map((status) => ({ game: { status } })),
    }) as unknown as Recap;
  expect(isLatest(day('2026-12-22', null, 'live', 'final'))).toBe(true);
  expect(isLatest(day('2026-12-21', '2026-12-23', 'final'))).toBe(false);
  // A day to come, and a season that hasn't started.
  expect(isLatest(day('2026-12-23', null, 'scheduled'))).toBe(false);
  expect(isLatest(day(null, null, 'scheduled'))).toBe(true);
});
