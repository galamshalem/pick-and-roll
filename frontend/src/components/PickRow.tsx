import { Link } from 'react-router';
import type { Game, Pick } from '../api/types';
import { formatGameDate } from '../lib/dates';
import { formatPoints, gameTitle, pickLabels, sidesOf } from '../lib/game';
import { gamePath } from '../lib/wayBack';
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
  const bonuses = [
    points && points.upset > 0 && `upset +${points.upset}`,
    points && points.heat_check > 0 && `Heat Check +${points.heat_check}`,
  ].filter(Boolean);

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
      <p className={`pick-result result-${pick.result}`}>
        {(pick.result === 'correct' || pick.result === 'wrong') && (
          <ResultIcon correct={pick.result === 'correct'} />
        )}
        <b>{RESULT_LABEL[pick.result]}</b>
        {points && pick.result !== 'void' && <span>{formatPoints(points.total)}</span>}
        {bonuses.length > 0 && <small>{bonuses.join(', ')}</small>}
      </p>
    </li>
  );
}
