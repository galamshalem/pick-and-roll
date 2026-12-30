import { Link, useLocation } from 'react-router';
import type { PlayerSummary, TeamSummary } from '../api/types';
import { playerAnchor, playerPath, useMarkPlace, type WayBackState } from '../lib/wayBack';
import { PlayerDetails } from './PlayerDetails';
import { RosterSign } from './RosterSign';
import { PlayerPhoto, TeamLogo } from './RoundImage';

/** Players of any team, with the way back to this same search. */
export function FoundPlayers({
  players,
  teams,
}: {
  players: PlayerSummary[];
  teams: TeamSummary[];
}) {
  const { pathname, search } = useLocation();
  const markPlace = useMarkPlace();

  return (
    <ul className="found-players" aria-label="Players">
      {players.map((player, index) => {
        const anchor = playerAnchor(player.id);
        const state: WayBackState = {
          fromTeam: { path: `${pathname}${search}#${anchor}`, label: 'all teams' },
        };
        // The two lists load apart, so a team may be missing for a moment. That is no sign of anything.
        const team = teams.find(({ id }) => id === player.team_id);
        return (
          <li key={player.id}>
            <Link
              className="found-player"
              id={anchor}
              to={playerPath(player.id)}
              state={state}
              onClick={markPlace(anchor)}
            >
              <PlayerPhoto player={player} lazy={index >= 8} />
              <span className="found-name">
                {player.name} <PlayerDetails player={player} />
              </span>{' '}
              <span className="found-team">
                {team ? (
                  <>
                    <TeamLogo team={team} lazy={index >= 8} />
                    {team.name}
                  </>
                ) : (
                  <RosterSign status={player.roster_status} />
                )}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
