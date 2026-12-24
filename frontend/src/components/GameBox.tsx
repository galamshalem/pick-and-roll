import { Link } from 'react-router';
import type { Game, Team } from '../api/types';
import { gameLine } from '../lib/gameLine';
import { useLinkToGame } from '../lib/wayBack';
import { ResultIcon } from './MyResult';
import { TeamLogo } from './RoundImage';

interface Props {
  game: Game;
  now: number;
  /** On the first screen, so its logos load at once. */
  isFirst: boolean;
}

/** One game of a day, small. The whole box leads to the game's own page. */
export function GameBox({ game, now, isFirst }: Props) {
  const { state, mine } = gameLine(game, now);
  return (
    <Link
      className={mine?.tone === 'open' ? 'game-box game-box-open' : 'game-box'}
      {...useLinkToGame(game)}
    >
      <span className="box-teams">
        <BoxTeam team={game.away} isFirst={isFirst} />
        <span className="box-versus"> vs </span>
        <BoxTeam team={game.home} isFirst={isFirst} />
      </span>
      <span className="visually-hidden">. </span>
      <span className="box-line">
        <span>
          <span className={game.status === 'live' ? 'status-live' : undefined}>{state}</span>
          {mine && <span aria-hidden="true"> ·</span>}
        </span>
        {mine && (
          <>
            <span className="visually-hidden">, </span>
            <span className={`box-mine box-mine-${mine.tone}`}>
              {(mine.tone === 'correct' || mine.tone === 'wrong') && (
                <ResultIcon correct={mine.tone === 'correct'} />
              )}
              {mine.text}
            </span>
          </>
        )}
      </span>
    </Link>
  );
}

function BoxTeam({ team, isFirst }: { team: Team; isFirst: boolean }) {
  return (
    <span className="box-team">
      <TeamLogo team={team} lazy={!isFirst} />
      <span className="box-name">{team.name}</span>
      <span className="visually-hidden">, </span>
      <span className="box-record">
        {team.wins}-{team.losses}
      </span>
    </span>
  );
}
