import type { PlayerAverages } from '../api/types';
import {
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
