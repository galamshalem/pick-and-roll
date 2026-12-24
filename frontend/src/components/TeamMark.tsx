import type { Team } from '../api/types';
import { TeamLogo } from './RoundImage';

interface Props {
  team: Team;
  score: number | null;
  isMyPick: boolean;
  isBotPick: boolean;
  isWinner: boolean;
  isFirst: boolean;
}

/** One team on a card. A picked team is circled, as on a coach's board, and also labelled. */
export function TeamMark({ team, score, isMyPick, isBotPick, isWinner, isFirst }: Props) {
  return (
    <span className="team">
      <TeamHead team={team} isCircled={isMyPick} isFirst={isFirst} />
      <span className="team-name">{team.name}</span>
      <span className="team-record">
        <span className="visually-hidden">Record: </span>
        {team.wins}-{team.losses}
      </span>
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
    </span>
  );
}

/** Logo and abbreviation. The ring goes around the letters only, clear of the round logo. */
export function TeamHead(props: { team: Team; isCircled: boolean; isFirst: boolean }) {
  const { team, isCircled, isFirst } = props;
  return (
    <span className="team-head">
      <TeamLogo team={team} lazy={!isFirst} />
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
