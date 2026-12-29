import type { Game } from '../api/types';
import { formatPoints, isDelayed, isRevealed } from '../lib/game';
import { Breakdown } from './Breakdown';

/** My side of the card: what I picked and what it earned. Points come from the server. */
export function MyResult({ game, now }: { game: Game; now: number }) {
  const { pick, status } = game;

  if (!pick) {
    if (status === 'live' || status === 'final') {
      return <p className="my-result">{NO_PICK[status]}</p>;
    }
    return (
      <div className="my-result">
        <p className="verdict">Picks are closed.</p>
        <p>{tooLate(game, now) ?? NO_PICK[status]}</p>
      </div>
    );
  }
  const team = game[pick.side].name;

  if (pick.result === 'pending') {
    return (
      <div className="my-result">
        <p className="verdict">You locked in {team}</p>
        <p>{PENDING[isDelayed(game, now) ? 'postponed' : status]}</p>
      </div>
    );
  }
  if (pick.result === 'void') {
    return (
      <div className="my-result">
        <p className="verdict">Void</p>
        <p>You picked {team}, but this game doesn't count. Your streak is safe.</p>
      </div>
    );
  }
  return (
    <div className={`my-result result-${pick.result}`}>
      <p className="verdict">
        <ResultIcon correct={pick.result === 'correct'} />
        {pick.result === 'correct' ? 'Correct' : 'Wrong'}
        {pick.points && <span className="points-total">{formatPoints(pick.points.total)}</span>}
      </p>
      <Breakdown pick={pick} />
    </div>
  );
}

/** For a game that is still to be played, but tipped off once: it takes no picks any more. */
function tooLate(game: Game, now: number): string | null {
  if (isDelayed(game, now)) return 'Picks closed when this game first tipped off.';
  if (game.status === 'postponed' && isRevealed(game)) {
    return 'This game has been postponed. Picks closed when it first tipped off.';
  }
  return null;
}

const NO_PICK: Record<Game['status'], string> = {
  // Also true for a delayed game that is about to tip off again.
  scheduled: "You didn't pick this game in time.",
  live: "You didn't pick this game, and it has started.",
  final: "You didn't pick this game.",
  postponed: 'This game has been postponed. You can pick it when it is back on the schedule.',
  cancelled: "This game was cancelled and won't be played.",
};

const PENDING: Record<Game['status'], string> = {
  scheduled: "It's final. Check back after the game.",
  live: 'The game is on.',
  final: 'Your points are being worked out.',
  postponed: 'Your pick stands and will be scored when the game is played.',
  cancelled: "This game won't be played.",
};

export function ResultIcon({ correct }: { correct: boolean }) {
  return (
    <svg className="result-icon" viewBox="0 0 20 20" aria-hidden="true">
      <path d={correct ? 'M4 10.5l4 4 8-9' : 'M5 5l10 10M15 5L5 15'} />
    </svg>
  );
}
