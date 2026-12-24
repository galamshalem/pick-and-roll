import type { Game, Side } from '../api/types';

/** While a game is live or due to start. */
export const REFRESH_MS = 30_000;
/** While a picked game waits for the bot, which picks once on game day. */
export const FORECAST_REFRESH_MS = 2 * 60_000;

/** The server's answer. `now`, the browser's clock, only counts for a backend that doesn't say. */
export function arePicksOpen(game: Game, now: number): boolean {
  const { picks_open: answer }: Partial<Game> = game;
  return answer ?? (game.status === 'scheduled' && !isPastTipoff(game, now));
}

export function isPastTipoff({ tipoff_at }: Game, now: number): boolean {
  return Date.parse(tipoff_at) <= now;
}

/** Live, or due to have started by the server's clock or this one. */
export function isMoving(game: Game): boolean {
  if (game.status !== 'scheduled') return game.status === 'live';
  const now = Date.now();
  return isPastTipoff(game, now) || !arePicksOpen(game, now);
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
