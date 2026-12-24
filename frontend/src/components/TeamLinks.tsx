import type { MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import type { Game } from '../api/types';
import { fromGame } from '../lib/fromGame';
import { sidesOf } from '../lib/game';

/** Links to both teams, in the same place on every card and apart from the pick controls. */
export function TeamLinks({ game }: { game: Game }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const from = fromGame(game, pathname + search);

  // Mark this card in the page's own history entry, so the browser's Back button finds it too.
  function rememberCard(event: MouseEvent) {
    const opensElsewhere = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (event.button === 0 && !opensElsewhere) void navigate(from.path, { replace: true });
  }

  return (
    <nav className="team-links" aria-label="Players and injuries">
      <p aria-hidden="true">Players and injuries</p>
      {sidesOf(game).map(([side, team]) => (
        <Link
          key={side}
          to={`/teams/${encodeURIComponent(team.id)}`}
          state={{ fromGame: from }}
          onClick={rememberCard}
        >
          {team.name}
        </Link>
      ))}
    </nav>
  );
}
