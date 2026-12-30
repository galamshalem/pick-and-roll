import type { Absence, Availability, Player, PlayerAverages, RosterStatus } from '../api/types';
import { formatGameDate } from './dates';

export type Stat = keyof PlayerAverages;
export type Direction = 'desc' | 'asc';
export type StatGroup = 'main' | 'time' | 'defense' | 'shooting';

/** Phones show one group at a time, in the order of `slot`; wide screens show every column. */
export const STATS: {
  key: Stat;
  short: string;
  name: string;
  group: StatGroup;
  slot: 1 | 2 | 3;
}[] = [
  { key: 'points', short: 'PTS', name: 'points', group: 'main', slot: 1 },
  { key: 'rebounds', short: 'REB', name: 'rebounds', group: 'main', slot: 2 },
  { key: 'assists', short: 'AST', name: 'assists', group: 'main', slot: 3 },
  { key: 'games', short: 'GP', name: 'games played', group: 'time', slot: 1 },
  { key: 'minutes', short: 'MIN', name: 'minutes', group: 'time', slot: 2 },
  { key: 'steals', short: 'STL', name: 'steals', group: 'defense', slot: 1 },
  { key: 'blocks', short: 'BLK', name: 'blocks', group: 'defense', slot: 2 },
  {
    key: 'field_goal_pct',
    short: 'FG%',
    name: 'field goal percentage',
    group: 'shooting',
    slot: 1,
  },
  {
    key: 'three_point_pct',
    short: '3P%',
    name: 'three-point percentage',
    group: 'shooting',
    slot: 2,
  },
  {
    key: 'free_throw_pct',
    short: 'FT%',
    name: 'free throw percentage',
    group: 'shooting',
    slot: 3,
  },
];

export const STATUS_LABEL: Record<Availability['status'], string> = {
  available: 'Available',
  questionable: 'Questionable',
  out: 'Out',
  unknown: 'Unknown',
};

/** The only place with these words. Nothing for a player with a team. */
export const ROSTER_SIGN: Partial<Record<RosterStatus, string>> = {
  no_team: 'Not on a team',
  retired: 'Retired',
};

/** Missing percentages come after every number, and players without stats after those. */
export function sortPlayers(players: Player[], stat: Stat, direction: Direction): Player[] {
  const group = ({ averages }: Player) => (!averages ? 2 : averages[stat] === null ? 1 : 0);
  const sign = direction === 'desc' ? -1 : 1;
  return players.toSorted(
    (a, b) => group(a) - group(b) || sign * ((a.averages?.[stat] ?? 0) - (b.averages?.[stat] ?? 0)),
  );
}

export function isInjured({ availability }: Player): boolean {
  return availability.status === 'out' || availability.status === 'questionable';
}

export const STAT_GROUPS: { value: StatGroup; label: string }[] = [
  { value: 'main', label: 'Points, rebounds, assists' },
  { value: 'time', label: 'Games, minutes' },
  { value: 'defense', label: 'Steals, blocks' },
  { value: 'shooting', label: 'Shooting percentages' },
];

/** For example "4 out, 1 questionable". */
export function summarize(players: Player[]): string {
  const count = (status: Availability['status']) =>
    players.filter(({ availability }) => availability.status === status).length;
  const parts = (['out', 'questionable', 'unknown'] as const)
    .filter((status) => count(status) > 0)
    .map((status) => `${count(status)} ${status}`);
  return parts.length > 0 ? parts.join(', ') : 'Nobody listed as out or questionable';
}

/**
 * How long a player has been out, and when he last played: "Missed 15 games since Nov 24" and
 * "Last played Nov 22". All days are of this season, so they need no year.
 */
export function absenceLines({ games_missed, since, last_played }: Absence): [string, string?] {
  const games = `Missed ${games_missed} ${games_missed === 1 ? 'game' : 'games'}`;
  // It may be fewer than all games: he can have been on the bench before he got hurt.
  if (last_played === null) {
    return [
      games_missed === 0 ? "Hasn't played this season" : `${games}, hasn't played this season`,
    ];
  }
  if (games_missed === 0) return ["Hasn't missed a game yet"];
  return [
    since ? `${games} since ${formatGameDate(since, 'day')}` : games,
    `Last played ${formatGameDate(last_played, 'day')}`,
  ];
}
