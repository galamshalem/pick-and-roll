import type { Game, GameDetails, GameEvent, GameRecap, Recap, Side } from '../api/types';
import { formatPoints } from './game';

/** 5 is the first overtime, as in the API. */
export function periodName(period: number): string {
  if (period <= 4) return `Q${period}`;
  return period === 5 ? 'OT' : `OT${period - 4}`;
}

/** The same for a screen reader. */
export function periodWords(period: number): string {
  if (period <= 4) return `Quarter ${period}`;
  return period === 5 ? 'Overtime' : `Overtime ${period - 4}`;
}

/** The number stays on the line of its word. */
function count(value: number, one: string): string {
  return `${value}\u00a0${one}${value === 1 ? '' : 's'}`;
}

/** For example "40 points, 1 rebound, 10 assists". */
export function statLine({ points, rebounds, assists }: GameDetails['home_best']): string {
  return [count(points, 'point'), count(rebounds, 'rebound'), count(assists, 'assist')].join(', ');
}

/** What was unusual, as short sentences. All flagrant fouls share one. */
export function eventLines(events: GameEvent[], game: Game): string[] {
  const fouls = events.filter(({ kind }) => kind === 'flagrant_foul');
  const lines = events.map((event) => {
    if (event.kind !== 'flagrant_foul') return sentence(event, game);
    if (event !== fouls[0]) return null;
    const who = fouls.map((foul) => `${nameOf(foul, game) ?? 'a player'}${moment(foul)}`);
    return `Flagrant ${fouls.length === 1 ? 'foul' : 'fouls'} by ${inWords(who)}`;
  });
  return lines.filter((line) => line !== null);
}

/** Null for an event that isn't clear, or of a kind that this version doesn't know. */
function sentence(event: GameEvent, game: Game): string | null {
  const { kind, side, player, points, overtimes, clock, body_part } = event;
  const team = side && game[side].name;
  switch (kind) {
    case 'overtime':
      return (
        ['Overtime', 'Double overtime', 'Triple overtime'][(overtimes ?? 1) - 1] ??
        `${overtimes} overtimes`
      );
    case 'comeback':
      return team && points ? `${team} came back from ${count(points, 'point')} behind` : null;
    case 'late_winner':
      return player && `${player.name} scored the winning points ${timeLeft(clock)}`;
    case 'injury': {
      if (!player) return null;
      const isIll = body_part?.includes('illness') ?? false;
      const why = body_part ? ` (${body_part})` : '';
      return `${player.name} left the game${isIll ? '' : ' hurt'}${why}`;
    }
    case 'ejection':
      if (player) return `${player.name} was ejected${moment(event)}`;
      // Not "A Pistons coach": the API has no short names, and "a" or "an" would depend on the team.
      return `A coach${team ? ` of the ${team}` : ''} was ejected${moment(event)}`;
    default:
      return null;
  }
}

function nameOf({ player, side }: GameEvent, game: Game): string | null {
  return player?.name ?? (side && `the ${game[side].name}`);
}

/** For example " (Q3, 2:35)". */
function moment({ period, clock }: GameEvent): string {
  if (period === null) return '';
  // Under a minute it has no colon.
  const left = clock?.includes(':') === false ? `${clock} sec` : clock;
  return ` (${[periodName(period), left].filter(Boolean).join(', ')})`.replace(
    /(?<=.) /g,
    '\u00a0',
  );
}

function timeLeft(clock: string | null): string {
  const seconds = clock === null ? NaN : Number(clock.replace(/^0?0:/, ''));
  if (Number.isNaN(seconds)) return 'in the last seconds';
  if (seconds === 0) return 'at the final buzzer';
  return `with ${count(seconds, 'second')} left`;
}

function inWords(parts: string[]): string {
  const last = parts.at(-1) ?? '';
  return parts.length < 2 ? last : `${parts.slice(0, -1).join(', ')} and ${last}`;
}

/** My finished picks of the day in one line. Null without one: pending and void picks are not wrong. */
export function myDay(games: GameRecap[]): string | null {
  const picks = games
    .map(({ game }) => game.pick)
    .filter((pick) => pick?.result === 'correct' || pick?.result === 'wrong');
  if (picks.length === 0) return null;
  const correct = picks.filter((pick) => pick?.result === 'correct').length;
  const points = picks.reduce((sum, pick) => sum + (pick?.points?.total ?? 0), 0);
  return `You got ${correct} of ${picks.length} right, ${formatPoints(points)}`;
}

export function hasFinished(recap: Recap): boolean {
  return recap.games.some(({ game }) => game.status === 'final');
}

/** Whether no later day has a finished game. Also when there is none at all, but not for a day to come. */
export function isLatest(recap: Recap): boolean {
  if (recap.next_date !== null) return false;
  return hasFinished(recap) || recap.previous_date === null;
}

export function scoreOf(game: Game, side: Side): number | null {
  return side === 'home' ? game.home_score : game.away_score;
}
