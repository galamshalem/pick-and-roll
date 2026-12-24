import { Link, useLocation } from 'react-router';
import { readWayBack } from '../lib/wayBack';

/** Back to where this page was opened from, and one place that is always there. */
export function WayBack({ to, label }: { to: string; label: string }) {
  const { fromGame, fromTeam } = readWayBack(useLocation().state);
  const from = fromTeam ?? fromGame;
  return (
    <nav className="way-back" aria-label="Back">
      {from && (
        // A team page needs its own way back to the game.
        <Link to={from.path} state={fromTeam && { fromGame }}>
          Back to {from.label}
        </Link>
      )}
      <Link to={to}>{label}</Link>
    </nav>
  );
}
