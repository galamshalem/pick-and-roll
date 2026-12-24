import type { Game, Points } from '../api/types';
import { formatPoints } from '../lib/game';

/** My side of the card: what I picked and what it earned. Points come from the server. */
export function MyResult({ game }: { game: Game }) {
  const { pick, status } = game;

  if (!pick) {
    if (status === 'live' || status === 'final') {
      return <p className="my-result">{NO_PICK[status]}</p>;
    }
    return (
      <div className="my-result">
        <p className="verdict">Picks are closed.</p>
        <p>{NO_PICK[status]}</p>
      </div>
    );
  }
  const team = game[pick.side].name;

  if (pick.result === 'pending') {
    return (
      <div className="my-result">
        <p className="verdict">You locked in {team}</p>
        <p>{PENDING[status]}</p>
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
      {pick.points && pick.points.total > 0 && <Breakdown points={pick.points} />}
    </div>
  );
}

const NO_PICK: Record<Game['status'], string> = {
  scheduled: 'Tip-off time has passed.',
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

function Breakdown({ points }: { points: Points }) {
  const parts: [string, number][] = [
    ['Correct pick', points.base],
    ['Upset bonus', points.upset],
    ['Heat Check', points.heat_check],
  ];
  return (
    <ul className="breakdown" aria-label="Points">
      {parts
        .filter(([, value]) => value > 0)
        .map(([label, value]) => (
          <li key={label}>
            {label} <b>+{value}</b>
          </li>
        ))}
    </ul>
  );
}

export function ResultIcon({ correct }: { correct: boolean }) {
  return (
    <svg className="result-icon" viewBox="0 0 20 20" aria-hidden="true">
      <path d={correct ? 'M4 10.5l4 4 8-9' : 'M5 5l10 10M15 5L5 15'} />
    </svg>
  );
}
