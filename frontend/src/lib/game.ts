import type { Game, Side } from '../api/types';

/** While a game is live or due to start. */
export const REFRESH_MS = 30_000;
/** While a picked game waits for the bot, which picks once on game day. */
export const FORECAST_REFRESH_MS = 2 * 60_000;

/** The server's answer. `now`, the browser's clock, only counts for a backend that doesn't say. */
export function arePicksOpen(game: Game, now: number): boolean {
  const { picks_open: answer }: Partial<Game> = game;
  return answer ?? (game.status === 'scheduled' && !isRevealed(game) && !isPastTipoff(game, now));
}

/**
 * Whether the game has reached its tip-off once. From then on everybody may see the picks, and nobody can
 * make one, also when the game is then delayed or postponed. An older backend doesn't say: then only a
 * game that is on or over counts.
 */
export function isRevealed(game: Game): boolean {
  const { revealed: answer }: Partial<Game> = game;
  return answer ?? (game.status === 'live' || game.status === 'final');
}

/** Browser clocks can be behind, and a normal game at its tip-off must not look delayed. */
const DELAY_MARGIN_MS = 5 * 60_000;

/** It reached its tip-off, and then got a later one. */
export function isDelayed(game: Game, now: number): boolean {
  return (
    game.status === 'scheduled' &&
    isRevealed(game) &&
    Date.parse(game.tipoff_at) > now + DELAY_MARGIN_MS
  );
}

export function isPastTipoff({ tipoff_at }: Game, now: number): boolean {
  return Date.parse(tipoff_at) <= now;
}

/** Live, or due to have started by the server's clock or this one. A delayed game waits for its new time. */
export function isMoving(game: Game): boolean {
  if (game.status !== 'scheduled') return game.status === 'live';
  const now = Date.now();
  return isPastTipoff(game, now) || (!arePicksOpen(game, now) && !isDelayed(game, now));
}

/** For example "New York Knicks at Boston Celtics". */
export function gameTitle({ away, home, neutral_site }: Game): string {
  return `${away.name} ${neutral_site ? 'vs' : 'at'} ${home.name}`;
}

export function sidesOf<T>(value: { home: T; away: T }): [Side, T][] {
  // The away team comes first, as in "Knicks at Celtics".
  return [
    ['away', value.away],
    ['home', value.home],
  ];
}

export type LabelKind = 'winner' | 'mine' | 'bot' | 'selected';

/** Who picked this team. The bot's side is only there once the server may reveal it. */
export function pickLabels({ pick, bot }: Game, side: Side): LabelKind[] {
  const labels: LabelKind[] = [];
  if (pick?.side === side) labels.push('mine');
  if (bot?.side === side) labels.push('bot');
  return labels;
}

/** The same with the winner first, for the game's own page. */
export function gameLabels(game: Game, side: Side): LabelKind[] {
  const labels = pickLabels(game, side);
  return game.winner === side ? ['winner', ...labels] : labels;
}

export function formatPoints(total: number): string {
  return total > 0 ? `+${total} points` : '0 points';
}

/** The marks a chance must not cross by rounding: the 40% upset line, for both teams, an even
 *  game, and a sure thing. */
const MARKS = [0, 40, 50, 60, 100];

/**
 * Win chances as text. Whole percentages, with decimals only where rounding would mislead:
 * 39.6% is an upset although it rounds to 40%, and 50.3% is not an even game.
 */
export function formatChances(homeWinProbability: number): { home: string; away: string } {
  const exact = homeWinProbability * 100;
  const keepsSide = (value: number) =>
    MARKS.every((mark) => Math.sign(value - mark) === Math.sign(exact - mark));
  let digits = 0;
  while (digits < 3 && !keepsSide(Number(exact.toFixed(digits)))) digits += 1;
  const home = Number(exact.toFixed(digits));
  return { home: `${home.toFixed(digits)}%`, away: `${(100 - home).toFixed(digits)}%` };
}
