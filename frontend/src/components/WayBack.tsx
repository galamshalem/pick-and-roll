import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { readWayBack, type Place, type WayBackState } from '../lib/wayBack';

interface Props {
  /** The page this one was opened from, when that isn't Tonight. */
  first?: Place & { state?: WayBackState };
  /** Leaves out Tonight when there is a `first`, so that a page has one arrow. */
  firstOnly?: boolean;
  /** The box to come back to, as #game-…, when the game is one of tonight's. */
  tonightAnchor?: string;
  /** A quieter link that is always there, such as the list of teams. */
  children?: ReactNode;
}

/** The arrow buttons at the top of every page except Tonight. */
export function WayBack({ first, firstOnly = false, tonightAnchor = '', children }: Props) {
  return (
    <nav className="way-back" aria-label="Back">
      {first && (
        <Link className="back-button" to={first.path} state={first.state}>
          <Arrow />
          Back to {first.label}
        </Link>
      )}
      {!(first && firstOnly) && (
        <Link className="back-button" to={`/${tonightAnchor}`} aria-label="Back to Tonight">
          <Arrow />
          Tonight
        </Link>
      )}
      {children}
    </nav>
  );
}

/** For pages that open from a game or a team: back to that, or to Tonight when opened directly. */
export function WayBackToOrigin({ children }: { children?: ReactNode }) {
  const { fromGame, fromTeam } = readWayBack(useLocation().state);
  // A team page needs its own way back to the game.
  const first = fromTeam ? { ...fromTeam, state: { fromGame } } : fromGame;
  return (
    <WayBack first={first} firstOnly>
      {children}
    </WayBack>
  );
}

function Arrow() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d="M17 10H4M10 3.5L3.5 10l6.5 6.5" />
    </svg>
  );
}
