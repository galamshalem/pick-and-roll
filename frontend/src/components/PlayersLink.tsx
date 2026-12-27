import { Link } from 'react-router';
import type { Game, Side } from '../api/types';
import { useFromGame } from '../lib/wayBack';

/** Under a team's record on its game: who plays, and who is hurt. */
export function PlayersLink({ game, side }: { game: Game; side: Side }) {
  const { id, name } = game[side];
  return (
    <Link
      className="players-link"
      to={`/teams/${encodeURIComponent(id)}`}
      aria-label={`Players & injuries, ${name}`}
      {...useFromGame(game)}
    >
      Players & injuries
    </Link>
  );
}
