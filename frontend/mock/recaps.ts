import type { Game, GameDetails, GameEvent, GameRecap } from '../src/api/types';
import { rosterOf } from './rosters.ts';

/** How many overtimes a game had, and what else happened. Any other game had nothing unusual. */
const STORIES: Record<string, { overtimes?: number; events: Partial<GameEvent>[] }> = {
  'y-correct': {
    events: [
      { kind: 'comeback', side: 'home', points: 17 },
      { kind: 'late_winner', side: 'home', period: 4, clock: '0.8' },
      { kind: 'injury', side: 'away', body_part: 'left ankle' },
      { kind: 'injury', side: 'home', body_part: 'illness' },
      { kind: 'ejection', side: 'away', period: 3, clock: '2:35' },
      { kind: 'flagrant_foul', side: 'away', period: 4, clock: '10:42' },
      { kind: 'flagrant_foul', side: 'home', period: 4, clock: '5.8' },
    ],
  },
  'y-upset': { overtimes: 1, events: [] },
  'y-heat': { overtimes: 3, events: [{ kind: 'injury', side: 'home', body_part: null }] },
  'y-no-forecast': {
    events: [{ kind: 'ejection', side: 'home', player: null, period: 3, clock: '7:01' }],
  },
};

/** Final, but nobody has read its report yet. */
const WITHOUT_DETAILS = ['y-skipped', 't-wrong'];

export function recapOf(game: Game, now: number): GameRecap {
  const { id, status, home_score, away_score } = game;
  const isReady = status === 'final' && !WITHOUT_DETAILS.includes(id);
  if (!isReady || home_score === null || away_score === null) return { game, details: null };
  const { overtimes = 0, events } = STORIES[id] ?? { events: [] };
  const seed = home_score * 3 + away_score;

  const playerOf = (side: 'home' | 'away', index: number) => {
    const { players } = rosterOf(game[side].abbreviation, now);
    // One team has no roster in the mock, so others play for it.
    const team = players.length > 0 ? players : rosterOf('ATL', now).players;
    const { id, name, photo_url } = team[index % team.length]!;
    // The best player of the winning side in one game has left the league since.
    return { id, name, photo_url, has_page: !(game.id === 'y-upset' && side === 'away') };
  };
  const bestOf = (side: 'home' | 'away'): GameDetails['home_best'] => ({
    player: playerOf(side, seed % 3),
    points: 22 + ((seed + (side === 'home' ? 7 : 0)) % 19),
    rebounds: side === 'home' ? 1 + (seed % 12) : seed % 9,
    assists: side === 'home' ? seed % 11 : 1,
  });

  const all: Partial<GameEvent>[] = overtimes
    ? [{ kind: 'overtime', side: null, overtimes }, ...events]
    : events;
  const needsPlayer = ['late_winner', 'injury', 'ejection', 'flagrant_foul'];
  return {
    game,
    details: {
      periods: periodsOf(home_score, away_score, overtimes, seed),
      home_best: bestOf('home'),
      away_best: bestOf('away'),
      events: all.map((event, index) => ({
        kind: 'overtime',
        side: null,
        player:
          event.side && needsPlayer.includes(event.kind!) ? playerOf(event.side, 3 + index) : null,
        period: null,
        clock: null,
        body_part: null,
        points: null,
        overtimes: null,
        ...event,
      })),
    },
  };
}

/** They add up to the final score, and are equal before each overtime. */
function periodsOf(home: number, away: number, overtimes: number, seed: number) {
  if (overtimes === 0) return quarters(home, away, seed);
  const lowest = 6;
  const last = { home: lowest, away: lowest };
  last[home > away ? 'home' : 'away'] += Math.abs(home - away);
  const between = Array.from({ length: overtimes - 1 }, () => ({ home: 8, away: 8 }));
  const regular = Math.min(home, away) - lowest - 8 * (overtimes - 1);
  return [...quarters(regular, regular, seed), ...between, last];
}

function quarters(home: number, away: number, seed: number) {
  const split = (total: number, shift: number) => {
    const parts = [0, 1, 2].map(
      (n) => Math.floor(total / 4) + (((seed + shift) * (n + 2)) % 9) - 4,
    );
    return [...parts, total - parts.reduce((sum, one) => sum + one, 0)];
  };
  const [ours, theirs] = [split(home, 1), split(away, 5)];
  return ours.map((points, n) => ({ home: points, away: theirs[n]! }));
}
