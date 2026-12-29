import { Link } from 'react-router';
import type { Game, Pick } from '../api/types';
import { formatCount } from '../lib/botReport';
import { formatGameDate } from '../lib/dates';
import { formatPoints, gameTitle, isRevealed } from '../lib/game';
import { gamePath } from '../lib/wayBack';
import { Breakdown } from './Breakdown';
import { ResultIcon } from './MyResult';
import { PickTeams } from './PickTeams';

const RESULT_LABEL: Record<Pick['result'], string> = {
  pending: 'Waiting for game result',
  correct: 'Correct',
  wrong: 'Wrong',
  void: 'Void',
};

const STATUS_NOTE: Record<Game['status'], string> = {
  scheduled: 'Not started',
  live: 'Live',
  final: 'Final',
  postponed: 'Postponed',
  cancelled: 'Cancelled',
};

const NO_FORECAST: Record<Game['status'], string> = {
  scheduled: 'Sixth Man picks on game day',
  postponed: 'Sixth Man picks on the new game day',
  live: 'No Sixth Man forecast',
  final: 'No Sixth Man forecast',
  cancelled: 'No Sixth Man forecast',
};

/** One line of pick history. */
export function PickRow({ game, isFirst }: { game: Game; isFirst: boolean }) {
  const { pick, bot } = game;
  if (!pick) return null;
  const { points } = pick;
  const isFinished = pick.result === 'correct' || pick.result === 'wrong';

  return (
    <li className="pick-row">
      <p className="pick-when">
        <Link to={gamePath(game)}>
          {formatGameDate(game.date, 'short')}
          <span className="visually-hidden">, {gameTitle(game)}</span>
        </Link>
        <span>{STATUS_NOTE[game.status]}</span>
      </p>
      <PickTeams game={game} isFirst={isFirst} />
      <div className="pick-detail">
        {/* Read aloud with each team above. */}
        <p aria-hidden="true">{gameTitle(game)}</p>
        {!bot && <p>{isRevealed(game) ? NO_FORECAST.final : NO_FORECAST[game.status]}</p>}
      </div>
      <div className={`pick-result result-${pick.result}`}>
        <p className="pick-verdict">
          {isFinished && <ResultIcon correct={pick.result === 'correct'} />}
          <b>{RESULT_LABEL[pick.result]}</b>
          {pick.result === 'void' && <span>Doesn't count</span>}
        </p>
        <Breakdown pick={pick} />
        {isFinished && points && <p className="pick-sum">{formatPoints(points.total)}</p>}
        {isFinished && pick.points_after != null && (
          <p className="pick-total">Total {formatCount(pick.points_after)}</p>
        )}
      </div>
    </li>
  );
}
