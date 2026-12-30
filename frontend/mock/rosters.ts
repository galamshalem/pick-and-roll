// Made-up players: real people must not get invented injuries.
import type {
  Absence,
  RosterStatus,
  Availability,
  Player,
  PlayerAverages,
  TeamPage,
} from '../src/api/types';

type Roster = Pick<TeamPage, 'players' | 'stats_updated_at' | 'injuries_updated_at'>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const FIRST = 'Andre Ben Caleb Dario Eli Felix Gabe Hugo Isaac Jonah Kofi Leo Milo Nico'.split(' ');
const LAST =
  'Abara Brandt Castell Dorsey Ekholm Farrow Grieve Hollis Imbert Jarvik Kessel Lowry-Vance Mbeki Novak'.split(
    ' ',
  );

/** Warriors: the full variety. Nuggets: old report. Mavericks: no report. Suns: no players.
 *  Trail Blazers: no averages loaded. Everyone else: an ordinary roster. */
export function rosterOf(abbreviation: string, now: number): Roster {
  const ago = (time: number) => new Date(now - time).toISOString();
  const roster: Roster = {
    players: abbreviation === 'GS' ? varied(now) : ordinary(abbreviation, now),
    stats_updated_at: ago(3 * HOUR),
    injuries_updated_at: ago(12 * MINUTE),
  };
  if (abbreviation === 'DEN') roster.injuries_updated_at = ago(31 * HOUR);
  if (abbreviation === 'DAL') {
    roster.injuries_updated_at = null;
    roster.players = roster.players.map((player) => ({ ...player, availability: UNKNOWN }));
  }
  if (abbreviation === 'PHX') roster.players = [];
  if (abbreviation === 'POR') {
    roster.stats_updated_at = null;
    roster.players = roster.players.map((player) => ({ ...player, averages: null }));
  }
  // As in the contract: by points, players without stats last.
  roster.players.sort((a, b) => (b.averages?.points ?? -1) - (a.averages?.points ?? -1));
  return roster;
}

/** A drawn figure in the size of a real photo. Real portraits don't belong to invented players. */
export function portrait(n: number): string {
  const skin = ['#8d5524', '#c68642', '#e0ac69', '#5c3a21'][n % 4];
  const shirt = ['#1d428a', '#a8261c', '#0f4c3f', '#5a2d81', '#333f48'][n % 5];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 70">` +
    `<path fill="${shirt}" d="M14 70q4-17 26-19h16q22 2 26 19z"/>` +
    `<path fill="${skin}" d="M41 42h14v12q-7 6-14 0z"/>` +
    `<ellipse fill="${skin}" cx="48" cy="28" rx="14" ry="19"/>` +
    `<path fill="#241a14" d="M33 26q0-19 15-19t15 19q-4-9-15-9t-15 9z"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const AVAILABLE: Availability = {
  status: 'available',
  reason: null,
  expected_return: null,
  updated_at: null,
  absence: null,
};
const UNKNOWN: Availability = { ...AVAILABLE, status: 'unknown' };

function listed(
  now: number,
  status: Availability['status'],
  reason: string | null,
  returnsInDays: number | null,
  /** Games missed, and how many days ago the first of them and his last game were. */
  missed?: [games: number, since: number | null, lastPlayed: number | null],
): Availability {
  const day = (days: number) => new Date(now + days * 24 * HOUR).toISOString();
  const daysAgo = (days: number | null) => (days === null ? null : day(-days).slice(0, 10));
  const absence: Absence | null = missed
    ? { games_missed: missed[0], since: daysAgo(missed[1]), last_played: daysAgo(missed[2]) }
    : null;
  return {
    status,
    absence,
    reason,
    expected_return: returnsInDays === null ? null : day(returnsInDays).slice(0, 10),
    updated_at: day(-1),
  };
}

function ordinary(abbreviation: string, now: number): Player[] {
  const OUT = [
    listed(now, 'out', 'Left knee', 18, [1, 2, 4]),
    listed(now, 'out', 'Left knee', 18, [0, null, 1]),
    listed(now, 'out', 'Left knee', 18, [0, null, null]),
  ];
  const seed = [...abbreviation].reduce((sum, letter) => sum + letter.charCodeAt(0), 0);
  return FIRST.map((first, index) => ({
    id: `${abbreviation}-${index}`,
    name: `${first} ${LAST[(index + seed) % LAST.length]}`,
    photo_url: portrait(seed + index),
    jersey: String((seed + index * 7) % 56),
    position: ['G', 'F', 'C', 'G', 'F'][index % 5]!,
    averages: index === 13 ? null : averages(26.4 - index * 1.9, seed + index),
    availability:
      index === 1 && seed % 2 === 0
        ? listed(now, 'questionable', 'Right ankle', 1)
        : index === 6
          ? OUT[seed % 3]!
          : AVAILABLE,
  }));
}

function averages(points: number, n: number): PlayerAverages {
  const tenth = (value: number) => Math.round(value * 10) / 10;
  return {
    games: 29 - (n % 9),
    minutes: tenth(12 + points * 0.9),
    points: tenth(points),
    rebounds: tenth(2 + (n % 7) * 1.3),
    assists: tenth(1 + (n % 5) * 1.6),
    steals: tenth(0.3 + (n % 4) * 0.4),
    blocks: tenth(0.1 + (n % 6) * 0.3),
    field_goal_pct: tenth(41 + (n % 12) * 1.3),
    three_point_pct: tenth(29 + (n % 10) * 1.4),
    free_throw_pct: tenth(68 + (n % 11) * 2.3),
  };
}

function varied(now: number): Player[] {
  const player = (
    id: string,
    name: string,
    jersey: string | null,
    position: string | null,
    stats: PlayerAverages | null,
    availability: Availability = AVAILABLE,
  ): Player => ({
    id: `GS-${id}`,
    name,
    // One broken link, to show the initials.
    photo_url: id === '3' ? '/api/mock/broken-photo.png' : portrait(Number(id)),
    jersey,
    position,
    averages: stats,
    availability,
  });

  return [
    player('1', 'Marcus Vale', '0', 'G', averages(28.7, 4)),
    player(
      '2',
      'Konstantinos Papadimitropoulos-Whitfield',
      '00',
      'F',
      averages(21.3, 6),
      listed(now, 'questionable', 'Left hamstring tightness', 1),
    ),
    player(
      '3',
      'Theo Lindqvist',
      '41',
      'C',
      averages(17.9, 13),
      listed(now, 'out', 'Right knee surgery', 75, [15, 30, 32]),
    ),
    player('4', 'Jalen Okafor-Reyes', '7', 'G', averages(12.2, 9)),
    player('5', 'Dominik Vučerić', null, 'F', averages(9.8, 16)),
    player('6', 'Sam Idowu', '23', null, averages(8.1, 3), listed(now, 'out', null, null)),
    player('7', 'Owen Tran', null, null, averages(6.4, 11), listed(now, 'unknown', null, null)),
    player('8', "R.J. D'Arville", '12', 'C', {
      ...averages(3.3, 20),
      three_point_pct: null,
      free_throw_pct: null,
    }),
    player('9', 'Will Hart', '55', 'G', {
      games: 1,
      minutes: 2,
      points: 0,
      rebounds: 0,
      assists: 0,
      steals: 0,
      blocks: 0,
      field_goal_pct: null,
      three_point_pct: null,
      free_throw_pct: null,
    }),
    player('10', 'Pavel Zima', '31', 'F', null, listed(now, 'out', 'Illness', 3, [30, 65, null])),
    player('11', 'Desmond Bright', '18', 'G', null),
  ];
}

/** Players without a team. They have a page and are found in the search. */
export const FREE_PLAYERS: { player: Player; roster_status: RosterStatus }[] = [
  {
    roster_status: 'retired',
    player: free('1', 'Anton Brask', null, 'C', averages(17.4, 12)),
  },
  { roster_status: 'no_team', player: free('2', 'Milo Ferrand', null, null, null) },
  {
    roster_status: 'no_team',
    player: free('3', 'Massimiliano Castelbianco-Montefeltro', '30', 'F', averages(8.1, 8)),
  },
];

function free(
  id: string,
  name: string,
  jersey: string | null,
  position: string | null,
  stats: PlayerAverages | null,
): Player {
  return {
    id: `FREE-${id}`,
    name,
    photo_url: portrait(Number(id) + 20),
    jersey,
    position,
    averages: stats,
    availability: AVAILABLE,
  };
}
