import { Link } from 'react-router';
import type { Game, Pick } from '../api/types';
import { formatCount } from '../lib/botReport';
import { formatGameDate } from '../lib/dates';
import { formatPoints, gameTitle, pickLabels, sidesOf } from '../lib/game';
import { gamePath } from '../lib/wayBack';
import { Breakdown } from './Breakdown';
import { ResultIcon } from './MyResult';
import { TeamLogo } from './RoundImage';
import { TeamLabels } from './TeamLabels';

const RESULT_LABEL: Record<Pick['result'], string> = {
  pending: 'Waiting',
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
      <p className="pick-teams">
        {sidesOf(game).map(([side, team]) => {
          const score = side === 'home' ? game.home_score : game.away_score;
          return (
            <span key={side} className="pick-team">
              <TeamLogo team={team} lazy={!isFirst} />
              <span className="team-code" aria-hidden="true">
                {team.abbreviation}
              </span>
              <span className="visually-hidden">{team.name}</span>
              {score !== null && <span className="pick-score">{score}</span>}
              <TeamLabels kinds={pickLabels(game, side)} />
            </span>
          );
        })}
      </p>
      <div className="pick-detail">
        {/* Read aloud with each team above. */}
        <p aria-hidden="true">{gameTitle(game)}</p>
        {!bot && <p>{NO_FORECAST[game.status]}</p>}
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
