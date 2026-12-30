// Made-up careers for the made-up players of rosters.ts. The season under way has the averages
// that the team page shows, and careers are added up from their seasons, so the numbers agree.
import type {
  AllTimePlace,
  Career,
  CareerStats,
  Player,
  PlayerAverages,
  SeasonLine,
} from '../src/api/types';

type FindTeam = (abbreviation: string) => { id: string; name: string; logo_url: string };
/** [the year the season began, team, games, points per game] */
type Line = [year: number, team: string, games: number, points: number];

const THIS_YEAR = 2026;
/** The name then, and the team it is today. */
const PAST_TEAMS: Record<string, [name: string, today: string]> = {
  SEA: ['Seattle SuperSonics', 'OKC'],
};

const seasonName = (year: number) => `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
const tenth = (value: number) => Math.round(value * 10) / 10;

/** Marcus Vale: titles, two periods with the Warriors and a team that no longer exists. */
const STAR: Line[] = [
  [2025, 'GS', 71, 27.9],
  [2024, 'GS', 68, 28.4],
  [2023, 'GS', 74, 29.1],
  [2022, 'GS', 61, 30.3],
  [2021, 'LAL', 56, 28.2],
  [2020, 'LAL', 45, 27.4],
  [2019, 'LAL', 67, 27.8],
  [2018, 'LAL', 55, 27.3],
  [2017, 'GS', 76, 26.4],
  [2016, 'GS', 79, 25.3],
  [2015, 'GS', 80, 30.1],
  [2014, 'GS', 78, 23.8],
  [2013, 'MIA', 77, 27.1],
  [2012, 'MIA', 76, 26.8],
  [2011, 'MIA', 62, 27.1],
  [2010, 'MIA', 79, 26.7],
  [2009, 'MIA', 76, 26.2],
  [2008, 'MIA', 81, 25.4],
  [2007, 'SEA', 80, 20.3],
  [2006, 'SEA', 78, 17.6],
];
const STAR_PLAYOFFS: Line[] = [
  [2023, 'GS', 12, 29.7],
  [2019, 'LAL', 11, 28.6],
  [2017, 'GS', 21, 29.4],
  [2016, 'GS', 17, 28.1],
  [2015, 'GS', 24, 27.2],
  [2014, 'GS', 21, 28.3],
  [2012, 'MIA', 7, 25.9],
  [2011, 'MIA', 23, 30.3],
];

/** Invented totals. The rest of the players have no place, as most people. */
const ALL_TIME: Record<string, AllTimePlace[]> = {
  // Marcus Vale: four, the most there can be.
  'GS-1': [
    { stat: 'points', rank: 1, total: 43890 },
    { stat: 'assists', rank: 4, total: 11942 },
    { stat: 'three_pointers', rank: 6, total: 2650 },
    { stat: 'rebounds', rank: 10, total: 13105 },
  ],
  // These two share a place.
  'GS-2': [{ stat: 'three_pointers', rank: 2, total: 3480 }],
  'GS-4': [{ stat: 'three_pointers', rank: 2, total: 3480 }],
  'FREE-1': [{ stat: 'rebounds', rank: 1, total: 17012 }],
  // His career can't be fetched, but this is known.
  'GS-10': [{ stat: 'three_pointers', rank: 1, total: 4339 }],
};

/** Invented too. Most players have none. */
const NICKNAMES: Record<string, string[]> = {
  'GS-1': ['The Conductor', 'Showtime Vale'],
  'GS-4': ['Turbo'],
  'FREE-1': ['The Lighthouse'],
};

export const nicknamesOf = (id: string): string[] => NICKNAMES[id] ?? [];

export const allTimeOf = (id: string): AllTimePlace[] => ALL_TIME[id] ?? [];

/** Null for Pavel Zima, whose career can't be fetched. */
export function careerOf(
  player: Player,
  /** Null for somebody without one. His averages are then only what his past is made of. */
  team: string | null,
  findTeam: FindTeam,
): Career | null {
  const { id, averages } = player;
  const now: SeasonLine[] =
    averages && team ? [{ season: seasonName(THIS_YEAR), team, averages }] : [];
  const build = (past: Line[], playoffs: Line[] = []) => ({
    joined: past.at(-1)?.[0] ?? (averages ? THIS_YEAR : null),
    seasons_played: new Set(past.map(([year]) => year)).size + now.length,
    teams: teamsOf(averages && team ? [[THIS_YEAR, team], ...past] : past, team, findTeam),
    regular_season: statsOf([...now, ...linesOf(past, averages)]),
    playoffs: statsOf(linesOf(playoffs, averages)),
  });

  switch (id) {
    case 'GS-1':
      return {
        ...build(STAR, STAR_PLAYOFFS),
        age: 39,
        height_inches: 81,
        weight_pounds: 250,
        birthplace: 'Akron, OH',
        draft: { year: 2006, round: 1, pick: 2, team: 'SEA' },
        titles: [
          { season: '2017-18', team: 'Golden State Warriors' },
          { season: '2016-17', team: 'Golden State Warriors' },
          { season: '2014-15', team: 'Golden State Warriors' },
          { season: '2011-12', team: 'Miami Heat' },
        ],
        awards: [
          { name: 'MVP', seasons: ['2015-16', '2012-13', '2011-12', '2009-10'], college: false },
          { name: 'Finals MVP', seasons: ['2016-17', '2011-12'], college: false },
          {
            name: 'All-Star',
            seasons: Array.from({ length: 18 }, (_, index) => seasonName(2025 - index)),
            college: false,
          },
          {
            name: 'All-NBA 1st Team',
            seasons: [2023, 2017, 2016, 2015, 2014, 2013, 2012, 2011, 2010, 2009].map(seasonName),
            college: false,
          },
          { name: 'All-Defensive 2nd Team', seasons: ['2013-14'], college: false },
          { name: 'Rookie of the Year', seasons: ['2006-07'], college: false },
        ],
      };
    case 'GS-4': // Traded in the middle of last season.
      return {
        ...build(
          [
            [2025, 'GS', 30, 13.8],
            [2025, 'SAC', 41, 10.6],
            [2024, 'SAC', 75, 9.9],
            [2023, 'SAC', 66, 7.2],
          ],
          [[2025, 'GS', 6, 11.5]],
        ),
        age: 25,
        height_inches: 75,
        weight_pounds: 195,
        birthplace: 'Lagos, Nigeria',
        draft: { year: 2023, round: 2, pick: 38, team: 'SAC' },
        titles: [],
        awards: [
          { name: 'All-Rookie 2nd Team', seasons: ['2023-24'], college: false },
          { name: 'Wooden Award', seasons: ['2022-23'], college: true },
        ],
      };
    case 'GS-8': // Much that the source doesn't say.
      return {
        ...build([[2025, 'GS', 9, 2.1]]),
        age: null,
        height_inches: null,
        weight_pounds: null,
        birthplace: null,
        draft: null,
        titles: [],
        awards: [],
      };
    case 'FREE-1': // Retired.
      return {
        ...build(
          Array.from({ length: 19 }, (_, index): Line => {
            const year = 2019 - index;
            return [year, year > 2016 ? 'SA' : year > 2007 ? 'CHI' : 'SEA', 78, 14 + (index % 9)];
          }),
          [[2018, 'SA', 24, 17.2]],
        ),
        age: 47,
        height_inches: 83,
        weight_pounds: 265,
        birthplace: 'Split, Croatia',
        draft: { year: 2001, round: 1, pick: 5, team: 'SEA' },
        titles: [{ season: '2018-19', team: 'San Antonio Spurs' }],
        awards: [
          {
            name: 'All-Star',
            seasons: Array.from({ length: 11 }, (_, index) => seasonName(2016 - index)),
            college: false,
          },
          { name: 'Defensive Player of the Year', seasons: ['2011-12'], college: false },
        ],
      };
    case 'FREE-3': // Without a team since last season.
      return {
        ...build([
          [2025, 'CHA', 41, 6.2],
          [2024, 'CHA', 66, 8.9],
        ]),
        age: 29,
        height_inches: 80,
        weight_pounds: 215,
        birthplace: 'Turin, Italy',
        draft: null,
        titles: [],
        awards: [],
      };
    case 'GS-10':
    case 'FREE-2':
      return null;
  }
  if (team === null) return null;

  // Everybody else: up to six seasons with one team. Without averages, a rookie without games.
  const n = [...id].reduce((sum, letter) => sum + letter.charCodeAt(0), 0);
  const years = averages ? n % 7 : 0;
  const past = Array.from({ length: years }, (_, index): Line => {
    const points = tenth(averages!.points * (0.95 - index * 0.08));
    return [THIS_YEAR - 1 - index, team, 82 - ((n + index * 5) % 30), points];
  });
  return {
    ...build(past),
    age: 19 + years + (n % 3),
    height_inches: 74 + (n % 11),
    weight_pounds: 185 + (n % 9) * 9,
    birthplace: ['Chicago, IL', 'Belgrade, Serbia', 'Houston, TX', 'Paris, France'][n % 4]!,
    draft: { year: THIS_YEAR - years, round: 1 + (n % 2), pick: 1 + (n % 30), team },
    titles: [],
    awards: [],
  };
}

/** Season lines around the player's averages, with a whole-season row where he changed teams. */
function linesOf(lines: Line[], base: PlayerAverages | null): SeasonLine[] {
  if (!base) return [];
  const all = lines.map(([year, team, games, points]): SeasonLine => {
    const near = (value: number, step: number) =>
      tenth(Math.max(0, value + (((year * 7) % 5) - 2) * step));
    return {
      season: seasonName(year),
      team,
      averages: {
        games,
        points,
        minutes: tenth(12 + points * 0.85),
        rebounds: near(base.rebounds, 0.4),
        assists: near(base.assists, 0.4),
        steals: near(base.steals, 0.1),
        blocks: near(base.blocks, 0.1),
        field_goal_pct: near(base.field_goal_pct ?? 44, 1.1),
        three_point_pct: near(base.three_point_pct ?? 31, 1.4),
        free_throw_pct: near(base.free_throw_pct ?? 72, 1.2),
      },
    };
  });
  return all.flatMap((line, index) => {
    const parts = all.filter(({ season }) => season === line.season);
    const isFirst = all[index - 1]?.season !== line.season;
    return parts.length > 1 && isFirst
      ? [{ season: line.season, team: null, averages: combine(parts) }, line]
      : [line];
  });
}

function combine(lines: SeasonLine[]): PlayerAverages {
  const games = lines.reduce((sum, { averages }) => sum + averages.games, 0);
  const mean = (key: keyof PlayerAverages) =>
    tenth(
      lines.reduce((sum, { averages }) => sum + (averages[key] ?? 0) * averages.games, 0) / games,
    );
  const share = (key: 'field_goal_pct' | 'three_point_pct' | 'free_throw_pct') =>
    lines.every(({ averages }) => averages[key] === null) ? null : mean(key);
  return {
    games,
    minutes: mean('minutes'),
    points: mean('points'),
    rebounds: mean('rebounds'),
    assists: mean('assists'),
    steals: mean('steals'),
    blocks: mean('blocks'),
    field_goal_pct: share('field_goal_pct'),
    three_point_pct: share('three_point_pct'),
    free_throw_pct: share('free_throw_pct'),
  };
}

function statsOf(seasons: SeasonLine[]): CareerStats {
  const parts = seasons.filter(({ team }) => team !== null);
  if (parts.length === 0) return { averages: null, totals: null, seasons: [] };
  const averages = combine(parts);
  const total = (key: 'points' | 'rebounds' | 'assists' | 'steals' | 'blocks') =>
    Math.round(parts.reduce((sum, line) => sum + line.averages[key] * line.averages.games, 0));
  return {
    averages,
    totals: {
      games: averages.games,
      points: total('points'),
      rebounds: total('rebounds'),
      assists: total('assists'),
      steals: total('steals'),
      blocks: total('blocks'),
      double_doubles: Math.round((averages.games * averages.rebounds) / 18),
      triple_doubles: Math.round((averages.games * averages.assists) / 90),
    },
    seasons,
  };
}

/** Newest first. A team he came back to is listed once, with a period for each stay. */
function teamsOf(
  lines: [year: number, team: string, ...unknown[]][],
  current: string | null,
  findTeam: FindTeam,
): Career['teams'] {
  const stays: { team: string; from: number; to: number | null }[] = [];
  for (const [year, team] of lines) {
    const last = stays.at(-1);
    if (last?.team === team) last.from = year;
    else
      stays.push({
        team,
        from: year,
        to: stays.length === 0 && team === current ? null : year + 1,
      });
  }
  return [...new Set(stays.map(({ team }) => team))].map((team) => {
    const past = PAST_TEAMS[team];
    const today = findTeam(past?.[1] ?? team);
    return {
      name: past?.[0] ?? today.name,
      team_id: today.id,
      logo_url: past ? null : today.logo_url,
      periods: stays.filter((stay) => stay.team === team).map(({ from, to }) => ({ from, to })),
    };
  });
}
