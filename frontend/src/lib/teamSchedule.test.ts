import type { Game } from '../api/types';
import { byMonth, splitSchedule } from './teamSchedule';

const NOW = Date.parse('2026-12-25T03:00:00Z');
const game = (id: string, status: Game['status'], tipoff_at: string, date = '2026-12-24') =>
  ({ id, status, tipoff_at, date }) as Game;
const ids = (games: Game[]) => games.map(({ id }) => id);

it("puts coming games nearest first, with tonight's, and earlier ones newest first", () => {
  const { coming, earlier } = splitSchedule(
    [
      game('never-played', 'postponed', '2026-11-20T00:00:00Z'),
      game('no-result', 'scheduled', '2026-12-01T00:00:00Z'),
      game('final', 'final', '2026-12-22T00:00:00Z'),
      game('cancelled-yesterday', 'cancelled', '2026-12-24T03:30:00Z'),
      game('final-tonight', 'final', '2026-12-25T00:00:00Z'),
      game('live', 'live', '2026-12-25T01:00:00Z'),
      game('called-off-tonight', 'postponed', '2026-12-25T01:30:00Z'),
      game('due', 'scheduled', '2026-12-25T02:55:00Z'),
      game('next', 'scheduled', '2026-12-27T00:00:00Z'),
    ],
    NOW,
  );
  expect(ids(coming)).toEqual(['live', 'called-off-tonight', 'due', 'next']);
  expect(ids(earlier)).toEqual([
    'final-tonight',
    'cancelled-yesterday',
    'final',
    'no-result',
    'never-played',
  ]);
});

it('groups by the month of the game day, not of the moment', () => {
  const months = byMonth([
    game('a', 'scheduled', '2026-12-30T00:00:00Z', '2026-12-29'),
    // Already January in London.
    game('b', 'scheduled', '2027-01-01T00:30:00Z', '2026-12-31'),
    game('c', 'scheduled', '2027-01-02T00:00:00Z', '2027-01-01'),
  ]);
  expect(months.map(({ name, games }) => [name, ids(games)])).toEqual([
    ['December 2026', ['a', 'b']],
    ['January 2027', ['c']],
  ]);
});
