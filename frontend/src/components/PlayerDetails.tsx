import type { Player } from '../api/types';

/** "#77 G", or less when a part is missing. */
export function PlayerDetails({
  player: { jersey, position },
}: {
  player: Pick<Player, 'jersey' | 'position'>;
}) {
  const details = [jersey !== null && `#${jersey}`, position].filter(Boolean);
  return details.length > 0 && <span className="player-details">{details.join(' ')}</span>;
}
