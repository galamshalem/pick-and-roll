import type { Game } from '../api/types';
import { formatTipoff } from './dates';
import { arePicksOpen, isDelayed, isPastTipoff, isRevealed } from './game';

/** `open`: a pick can still be made. */
export type LineTone = 'open' | 'plain' | 'correct' | 'wrong';

export interface GameLine {
  /** The time, or the state and the score with the away team first. */
  state: string;
  mine: { text: string; tone: LineTone } | null;
}

/** The one line on a game box. It must never use `game.bot`: the boxes give nothing away. */
export function gameLine(game: Game, now: number): GameLine {
  const { status, pick } = game;
  const picked = pick && plain(`Picked ${game[pick.side].abbreviation}`);

  switch (status) {
    case 'scheduled': {
      const isOpen = arePicksOpen(game, now);
      const isDue = isPastTipoff(game, now) || (!isOpen && !isDelayed(game, now));
      return {
        state: isDue ? 'Due to start' : formatTipoff(game.tipoff_at, game.date),
        mine: picked ?? (isOpen ? { text: 'Not picked', tone: 'open' } : plain('No pick')),
      };
    }
    case 'live':
      return { state: `Live${score(game)}`, mine: picked ?? plain('No pick') };
    case 'final':
      return {
        state: `Final${score(game)}`,
        mine: picked ? result(game, picked) : plain('No pick'),
      };
    case 'postponed':
      // Without a pick there is nothing to say, unless it is too late for one.
      return { state: 'Postponed', mine: picked ?? (isRevealed(game) ? plain('No pick') : null) };
    case 'cancelled':
      return { state: 'Cancelled', mine: picked && plain('Pick void') };
  }
}

function plain(text: string): GameLine['mine'] {
  return { text, tone: 'plain' };
}

function score({ away_score, home_score }: Game): string {
  return away_score === null || home_score === null ? '' : ` ${away_score}-${home_score}`;
}

function result({ pick }: Game, picked: GameLine['mine']): GameLine['mine'] {
  if (pick?.result === 'correct') return { text: 'Correct', tone: 'correct' };
  if (pick?.result === 'wrong') return { text: 'Wrong', tone: 'wrong' };
  // Not scored yet, or void.
  return pick?.result === 'void' ? plain('Pick void') : picked;
}
