import type { Game, Side, Team } from '../api/types';
import { PlayersLink } from './PlayersLink';
import { TeamLogo } from './RoundImage';

/** One team on a card. A picked team is circled, as on a coach's board, and also labelled. */
export function TeamMark({ game, side }: { game: Game; side: Side }) {
  const team = game[side];
  const score = side === 'home' ? game.home_score : game.away_score;
  const isMyPick = game.pick?.side === side;
  const isBotPick = game.bot?.side === side;
  const isWinner = game.winner === side;
  return (
    <div className="team">
      <TeamHead team={team} isCircled={isMyPick} />
      <span className="team-name">{team.name}</span>
      <TeamRecord team={team} />
      <PlayersLink game={game} side={side} />
      {score !== null && (
        <span className="team-score">
          <span className="visually-hidden">Score: </span>
          {score}
        </span>
      )}
      {(isMyPick || isBotPick || isWinner) && (
        <span className="tags">
          {isWinner && <span className="tag tag-winner">Winner</span>}
          {isMyPick && <span className="tag tag-mine">Your pick</span>}
          {isBotPick && <span className="tag tag-bot">Sixth Man</span>}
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

/** Logo and abbreviation. The ring goes around the letters only, clear of the round logo. */
export function TeamHead(props: { team: Team; isCircled: boolean }) {
  const { team, isCircled } = props;
  return (
    <span className="team-head">
      <TeamLogo team={team} lazy={false} />
      <span className="team-code" aria-hidden="true">
        {team.abbreviation}
        {isCircled && <PickRing />}
      </span>
    </span>
  );
}

export function PickRing() {
  return (
    <svg className="pick-ring" viewBox="0 0 120 70" preserveAspectRatio="none" aria-hidden="true">
      <path
        pathLength="100"
        d="M70 5C36 1 4 12 5 36c1 22 34 31 64 28 28-3 48-14 46-33C113 12 82 3 50 8"
      />
    </svg>
  );
}
