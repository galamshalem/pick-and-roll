import { useCallback } from 'react';
import { listLeaguePicks, listMyLeagues } from '../api/client';
import { describeError } from '../api/errors';
import type { Game } from '../api/types';
import { useAuth } from '../auth/useAuth';
import { sidesOf } from '../lib/game';
import { friendsByTeam } from '../lib/leagues';
import { useLoad } from '../lib/useLoad';

/** Who else picked what, over all my leagues. Only for a game that `isRevealed`. */
export function FriendsPicks({ game }: { game: Game }) {
  const { user } = useAuth();
  const gameId = game.id;
  // Nobody can pick any more, so once is enough.
  const load = useCallback(
    async (signal: AbortSignal) => {
      const leagues = await listMyLeagues(signal);
      return Promise.all(leagues.map(({ id }) => listLeaguePicks(id, gameId, signal)));
    },
    [gameId],
  );
  const { data: leagues, error, refresh } = useLoad(load);

  // The game itself matters more, so this part comes when it is there.
  if (error === null && (!leagues || leagues.length === 0)) return null;
  const friends = leagues && friendsByTeam(leagues, user?.username ?? '');
  const hasPicks = friends && friends.away.length + friends.home.length > 0;

  return (
    <section className="board friends" aria-labelledby="friends">
      <h2 id="friends">Friends' picks</h2>
      {!friends && (
        <div role="alert">
          <p>We couldn't load them. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Try again
          </button>
        </div>
      )}
      {friends && !hasPicks && <p>Nobody else in your leagues picked this game.</p>}
      {friends && hasPicks && (
        <div className="friends-teams">
          {sidesOf(game).map(([side, team]) => (
            <div key={side}>
              <h3 id={`friends-${side}`}>{team.name}</h3>
              {friends[side].length === 0 ? (
                <p>Nobody</p>
              ) : (
                <ul aria-labelledby={`friends-${side}`}>
                  {friends[side].map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
