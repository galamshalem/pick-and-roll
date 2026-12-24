import type { Game, Side, Team } from '../api/types';
import { gameLabels } from '../lib/game';
import { PlayersLink } from './PlayersLink';
import { TeamLogo } from './RoundImage';
import { TeamLabels } from './TeamLabels';

/** One team on a card, with its score and who picked it. */
export function TeamMark({ game, side }: { game: Game; side: Side }) {
  const team = game[side];
  const score = side === 'home' ? game.home_score : game.away_score;
  return (
    <div className="team">
      <TeamHead team={team} />
      <span className="team-name">{team.name}</span>
      <TeamLabels kinds={gameLabels(game, side)} />
      <TeamRecord team={team} />
      <PlayersLink game={game} side={side} />
      {score !== null && (
        <span className="team-score">
          <span className="visually-hidden">Score: </span>
          {score}
        </span>
      )}
    </div>
  );
}

export function TeamRecord({ team }: { team: Team }) {
  return (
    <span className="team-record">
      <span className="visually-hidden">Record: </span>
      {team.wins}-{team.losses}
    </span>
  );
}

export function TeamHead({ team }: { team: Team }) {
  return (
    <span className="team-head">
      <TeamLogo team={team} lazy={false} />
      <span className="team-code" aria-hidden="true">
        {team.abbreviation}
      </span>
    </span>
  );
}
