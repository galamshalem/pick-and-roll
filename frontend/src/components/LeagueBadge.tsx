import { useState } from 'react';
import type { League } from '../api/types';
import { BADGE_COLORS, badgeLetters } from '../lib/leagueBadge';

/** An older backend doesn't send the picture. */
type Badge = Pick<League, 'id' | 'name'> & Partial<Pick<League, 'picture_url'>>;

/**
 * The picture of a league, or letters. It is decoration: the name is always written beside it.
 * The letters are there until the picture covers them, and stay when it doesn't load.
 */
export function LeagueBadge({ league: { id, name, picture_url: url } }: { league: Badge }) {
  // Remembers the address that failed, so a new one is tried again.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className={`league-badge league-badge-${id % BADGE_COLORS}`} aria-hidden="true">
      <span>{badgeLetters(name)}</span>
      {url && url !== failedUrl && (
        <img key={url} src={url} alt="" onError={() => setFailedUrl(url)} />
      )}
    </span>
  );
}
