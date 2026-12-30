import type { PlayerAverages } from '../api/types';
import {
  allTimeTitle,
  joinSeasons,
  formatDraft,
  formatHeight,
  formatPeriods,
  formatWeight,
  playedFor,
  seasonRows,
  times,
} from './career';

it.each([
  [81, `6'9" (206 cm)`],
  [72, `6'0" (183 cm)`],
  [88, `7'4" (224 cm)`],
])('writes a height of %i inches', (inches, text) => expect(formatHeight(inches)).toBe(text));

it('writes weight, draft, periods and counts', () => {
  expect(formatWeight(250)).toBe('250 lb (113 kg)');
  expect(formatDraft({ year: 2003, round: 1, pick: 1, team: 'CLE' })).toBe(
    '2003, round 1, pick 1 (CLE)',
  );
  expect(formatDraft({ year: 2014, round: 2, pick: 41, team: null })).toBe(
    '2014, round 2, pick 41',
  );
  expect(
    formatPeriods([
      { from: 2014, to: 2018 },
      { from: 2003, to: 2010 },
    ]),
  ).toBe('2014-2018, 2003-2010');
  expect(formatPeriods([{ from: 2026, to: null }])).toBe('2026-now');
  expect(formatPeriods([{ from: 2020, to: 2020 }])).toBe('2020');
  expect([times(4, 'MVP'), times(1, 'MVP')]).toEqual(['4x MVP', 'MVP']);
});

it('puts the teams of one season under its whole-season row', () => {
  const averages = {} as PlayerAverages;
  const rows = seasonRows([
    { season: '2025-26', team: null, averages },
    { season: '2025-26', team: 'GS', averages },
    { season: '2025-26', team: 'SAC', averages },
    { season: '2024-25', team: 'SAC', averages },
  ]);
  expect(rows.map(({ team, kind }) => [team, kind])).toEqual([
    ['2 teams', 'whole'],
    ['GS', 'part'],
    ['SAC', 'part'],
    ['SAC', 'season'],
  ]);
});

it.each([
  ['DAL', 'Played in Dallas'],
  ['LAL', 'Played for the Lakers'],
  ['LAC', 'Played for the Clippers'],
  ['XYZ', 'Played for XYZ'],
])('says where a season with %s was played', (team, text) => expect(playedFor(team)).toBe(text));

it.each([
  [[], []],
  [['2025-26'], ['2025-26']],
  [
    ['2025-26', '2024-25'],
    ['2025-26', '2024-25'],
  ],
  [
    ['2025-26', '2024-25', '2023-24', '2020-21', '2000-01', '1999-00', '1998-99'],
    ['2023-24 to 2025-26', '2020-21', '1998-99 to 2000-01'],
  ],
])('joins three or more seasons in a row: %j', (seasons, joined) => {
  expect(joinSeasons(seasons)).toEqual(joined);
});

it.each([
  ['points', 1, "NBA's all-time leading scorer"],
  ['rebounds', 1, 'All-time leader in rebounds'],
  ['assists', 1, 'All-time leader in assists'],
  ['three_pointers', 1, 'All-time leader in 3-pointers made'],
  ['points', 2, '2nd all-time in points'],
  ['three_pointers', 3, '3rd all-time in 3-pointers made'],
  ['rebounds', 4, '4th all-time in rebounds'],
  ['assists', 10, '10th all-time in assists'],
] as const)('names place %s %i', (stat, rank, title) => {
  expect(allTimeTitle({ stat, rank, total: 1 })).toBe(title);
});
