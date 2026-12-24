import { Link } from 'react-router';
import type { Player } from '../api/types';
import { STATS, type Direction, type Stat, type StatGroup } from '../lib/roster';
import { useMarkPlace, playerAnchor, playerPath, type WayBackState } from '../lib/wayBack';
import { AvailabilityLabel } from './AvailabilityLabel';
import { PlayerPhoto } from './RoundImage';
import { StatValue } from './StatValue';

interface Props {
  players: Player[];
  caption: string;
  /** The columns a phone shows. */
  group: StatGroup;
  stat: Stat;
  direction: Direction;
  onSort: (stat: Stat) => void;
  statsLoaded: boolean;
  /** The way back from a player's page to this one. */
  wayBackTo: (anchor: string) => WayBackState;
}

// The roles look redundant, but phones lay the rows out with CSS grid, and some browsers then
// stop treating the elements as a table.
export function RosterTable(props: Props) {
  const { players, caption, group, stat, direction, onSort, statsLoaded, wayBackTo } = props;
  const markPlace = useMarkPlace();
  return (
    <table className="roster" role="table" data-group={group}>
      <caption className="visually-hidden">{caption}</caption>
      <thead role="rowgroup">
        <tr role="row">
          <th role="columnheader" scope="col">
            Player
          </th>
          {STATS.map(({ key, short, name, group: own, slot }) => (
            <th
              key={key}
              role="columnheader"
              scope="col"
              className={`stat stat-${own}`}
              style={{ gridColumn: slot + 1 }}
              aria-sort={
                key !== stat ? undefined : direction === 'desc' ? 'descending' : 'ascending'
              }
            >
              <button type="button" onClick={() => onSort(key)}>
                {short}
                <span className="visually-hidden"> {name}</span>
                {key === stat && (
                  <svg className={`sort-arrow sort-${direction}`} viewBox="0 0 10 6" aria-hidden>
                    <path d="M0 0h10L5 6z" />
                  </svg>
                )}
              </button>
            </th>
          ))}
          <th role="columnheader" scope="col" className="roster-availability">
            Availability
          </th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {players.map((player, index) => (
          <tr key={player.id} role="row">
            <th role="rowheader" scope="row">
              {/* The photo and the name are one link, so the keyboard stops once per player. */}
              <Link
                className="player"
                id={playerAnchor(player.id)}
                to={playerPath(player.id)}
                state={wayBackTo(playerAnchor(player.id))}
                onClick={markPlace(playerAnchor(player.id))}
              >
                <PlayerPhoto player={player} lazy={index >= 5} />
                <span>
                  <span className="player-name">{player.name}</span>
                  <PlayerDetails player={player} />
                </span>
              </Link>
            </th>
            {player.averages ? (
              STATS.map(({ key, group: own, slot }) => (
                <td
                  key={key}
                  role="cell"
                  className={`stat stat-${own}`}
                  style={{ gridColumn: slot + 1 }}
                >
                  <StatValue stat={key} value={player.averages![key]} />
                </td>
              ))
            ) : (
              <td role="cell" className="no-stats" colSpan={STATS.length}>
                {statsLoaded ? 'No games yet' : 'Averages not loaded'}
              </td>
            )}
            <td role="cell" className="roster-availability">
              <AvailabilityLabel availability={player.availability} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PlayerDetails({ player: { jersey, position } }: { player: Player }) {
  const details = [jersey !== null && `#${jersey}`, position].filter(Boolean);
  return details.length > 0 && <span className="player-details">{details.join(' ')}</span>;
}
