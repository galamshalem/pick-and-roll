// Words and rows for a player's page. Every number comes from the server.
import type { AllTimePlace, Career, SeasonLine } from '../api/types';
import { formatCount } from './botReport';

/** 81 is 6'9" and 206 cm. */
export function formatHeight(inches: number): string {
  return `${Math.floor(inches / 12)}'${inches % 12}" (${Math.round(inches * 2.54)} cm)`;
}

export function formatWeight(pounds: number): string {
  return `${pounds} lb (${Math.round(pounds * 0.45359237)} kg)`;
}

export function formatDraft({ year, round, pick, team }: NonNullable<Career['draft']>): string {
  return `${year}, round ${round}, pick ${pick}${team ? ` (${team})` : ''}`;
}

/** "2014-2018, 2003-2010", or "2026-now". */
export function formatPeriods(periods: Career['teams'][number]['periods']): string {
  return periods
    .map(({ from, to }) => (to === from ? `${from}` : `${from}-${to ?? 'now'}`))
    .join(', ');
}

/** "4x MVP", but plain "MVP" for a single one. */
export function times(count: number, name: string): string {
  return count > 1 ? `${count}x ${name}` : name;
}

/**
 * Newest first, with three or more seasons in a row as one: "2023-24", "2009-10 to 2017-18". Two in a
 * row stay two, which is just as short. Expects the newest first.
 */
export function joinSeasons(seasons: string[]): string[] {
  const runs: string[][] = [];
  for (const season of seasons) {
    const run = runs.at(-1);
    const isNext = run && parseInt(run.at(-1)!, 10) - parseInt(season, 10) === 1;
    if (isNext) run.push(season);
    else runs.push([season]);
  }
  return runs.flatMap((run) => (run.length > 2 ? [`${run.at(-1)} to ${run[0]}`] : run));
}

const ALL_TIME: Record<AllTimePlace['stat'], { name: string; unit: string }> = {
  three_pointers: { name: '3-pointers made', unit: 'made' },
  points: { name: 'points', unit: 'points' },
  rebounds: { name: 'rebounds', unit: 'rebounds' },
  assists: { name: 'assists', unit: 'assists' },
};

/** "All-time leader in assists", or "4th all-time in assists". Only for the first ten places. */
export function allTimeTitle({ stat, rank }: AllTimePlace): string {
  if (rank > 1)
    return `${rank}${{ 2: 'nd', 3: 'rd' }[rank] ?? 'th'} all-time in ${ALL_TIME[stat].name}`;
  return stat === 'points'
    ? "NBA's all-time leading scorer"
    : `All-time leader in ${ALL_TIME[stat].name}`;
}

/** The number and its unit: "4,339" and "made". */
export function allTimeTotal({ stat, total }: AllTimePlace): [string, string] {
  return [formatCount(total), ALL_TIME[stat].unit];
}

/** Cities, because they are right for old seasons too: New Orleans was once the Hornets. */
const PLACES: Record<string, string> = {
  ATL: 'Atlanta',
  BKN: 'Brooklyn',
  BOS: 'Boston',
  CHA: 'Charlotte',
  CHI: 'Chicago',
  CLE: 'Cleveland',
  DAL: 'Dallas',
  DEN: 'Denver',
  DET: 'Detroit',
  GS: 'Golden State',
  HOU: 'Houston',
  IND: 'Indiana',
  MEM: 'Memphis',
  MIA: 'Miami',
  MIL: 'Milwaukee',
  MIN: 'Minnesota',
  NJ: 'New Jersey',
  NO: 'New Orleans',
  NY: 'New York',
  OKC: 'Oklahoma City',
  ORL: 'Orlando',
  PHI: 'Philadelphia',
  PHX: 'Phoenix',
  POR: 'Portland',
  SA: 'San Antonio',
  SAC: 'Sacramento',
  SEA: 'Seattle',
  TOR: 'Toronto',
  UTAH: 'Utah',
  WSH: 'Washington',
};

/** "Played in Dallas". The two Los Angeles teams go by name. */
export function playedFor(team: string): string {
  if (team === 'LAL') return 'Played for the Lakers';
  if (team === 'LAC') return 'Played for the Clippers';
  return PLACES[team] ? `Played in ${PLACES[team]}` : `Played for ${team}`;
}

export interface SeasonRow {
  line: SeasonLine;
  /** The abbreviation, or how many teams a whole-season row adds up. */
  team: string;
  kind: 'season' | 'whole' | 'part';
}

/** Marks the whole-season rows and the team rows that belong to them. */
export function seasonRows(lines: SeasonLine[]): SeasonRow[] {
  const whole = new Set(lines.filter(({ team }) => team === null).map(({ season }) => season));
  return lines.map((line) => {
    if (line.team !== null) {
      return { line, team: line.team, kind: whole.has(line.season) ? 'part' : 'season' };
    }
    const parts = lines.filter(({ season, team }) => season === line.season && team !== null);
    return { line, team: parts.length > 0 ? `${parts.length} teams` : 'All teams', kind: 'whole' };
  });
}
