import { Link } from 'react-router';
import type { Game } from '../api/types';
import { sidesOf } from '../lib/game';
import { useLinkFromGame } from '../lib/wayBack';
import { TeamLogo } from './RoundImage';

/** Links to both teams, in the same place on every card and apart from the pick controls. */
export function TeamLinks({ game }: { game: Game }) {
  const canPick = game.status === 'scheduled' && !game.pick;
  const linkProps = useLinkFromGame(game);
  return (
    <nav className="team-links" aria-label="Players and injuries">
      {canPick ? (
        <p>The Sixth Man can't see injuries. You can:</p>
      ) : (
        <p aria-hidden="true">Players and injuries</p>
      )}
      {sidesOf(game).map(([side, team]) => (
        <Link key={side} to={`/teams/${encodeURIComponent(team.id)}`} {...linkProps}>
          <TeamLogo team={team} />
          {team.name}
        </Link>
      ))}
    </nav>
  );
}
