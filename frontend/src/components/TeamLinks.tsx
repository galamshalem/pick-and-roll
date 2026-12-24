import { Link } from 'react-router';
import type { Game } from '../api/types';
import { sidesOf } from '../lib/game';
import { useLinkFromGame } from '../lib/wayBack';

/** Links to both teams, in the same place on every card and apart from the pick controls. */
export function TeamLinks({ game }: { game: Game }) {
  const linkProps = useLinkFromGame(game);
  return (
    <nav className="team-links" aria-label="Players and injuries">
      <p aria-hidden="true">Players and injuries</p>
      {sidesOf(game).map(([side, team]) => (
        <Link key={side} to={`/teams/${encodeURIComponent(team.id)}`} {...linkProps}>
          {team.name}
        </Link>
      ))}
    </nav>
  );
}
