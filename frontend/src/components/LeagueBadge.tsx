import type { League } from '../api/types';
import { BADGE_COLORS, badgeLetters } from '../lib/leagueBadge';

/** The picture of a league. It is decoration: the name is always written beside it. */
export function LeagueBadge({ league: { id, name } }: { league: Pick<League, 'id' | 'name'> }) {
  return (
    <span className={`league-badge league-badge-${id % BADGE_COLORS}`} aria-hidden="true">
      {badgeLetters(name)}
    </span>
  );
}
