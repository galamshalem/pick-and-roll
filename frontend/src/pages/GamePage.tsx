import { useLocation, useParams } from 'react-router';
import { ApiError, describeError } from '../api/errors';
import { DayNotes } from '../components/DayNotes';
import { ErrorNotice } from '../components/ErrorNotice';
import { FriendsPicks } from '../components/FriendsPicks';
import { GameCard } from '../components/GameCard';
import { Loading } from '../components/Loading';
import { useLayout } from '../components/useLayout';
import { WayBack } from '../components/WayBack';
import { formatGameDate } from '../lib/dates';
import { gameTitle } from '../lib/game';
import { mayShowFriends } from '../lib/leagues';
import { useGame } from '../lib/useGame';
import { useNow } from '../lib/useNow';
import { useToday } from '../lib/useToday';
import { dayPath, gameAnchor, readWayBack } from '../lib/wayBack';

export function GamePage() {
  const { gameId = '' } = useParams();
  // A new game is a new page: nothing of the last one, like a failed pick, may stay.
  return <GameView key={gameId} gameId={gameId} />;
}

function GameView({ gameId }: { gameId: string }) {
  const { game, error, refresh, replaceGame } = useGame(gameId);
  const { choices, choose } = useLayout();
  const { fromList } = readWayBack(useLocation().state);
  const today = useToday();
  // Until the server has said which day it is, Vote is the one way back that is always right.
  const mayBeTonight = today === null || game?.date === today;
  const now = useNow(10_000);
  const isUnknownGame = error instanceof ApiError && error.status === 404;

  return (
    <div className="game-page">
      <title>{`${game ? gameTitle(game) : 'Game'} | Pick & Roll`}</title>
      <div className="hero hero-game">
        <WayBack
          firstOnly
          first={
            fromList ??
            (game && !mayBeTonight
              ? {
                  path: `${dayPath(game.date, today)}#${gameAnchor(game.id)}`,
                  label: formatGameDate(game.date, 'button'),
                }
              : undefined)
          }
          tonightAnchor={game && mayBeTonight ? `#${gameAnchor(game.id)}` : ''}
        />
        {game && <h1>{gameTitle(game)}</h1>}
      </div>

      {!game && !error && <Loading label="Loading the game" />}
      {!game && isUnknownGame && (
        <div className="notice">
          <h1>We don't know that game</h1>
          <p>There is no game at this address.</p>
        </div>
      )}
      {!game && error !== null && !isUnknownGame && (
        <ErrorNotice error={error} onRetry={() => void refresh()} />
      )}
      {game && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This game may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}

      {game && (
        <>
          <GameCard
            game={game}
            now={now}
            choice={choices[game.id] ?? null}
            onChoose={(side) => choose(game.id, side)}
            onGame={replaceGame}
          />
          {mayShowFriends(game) && <FriendsPicks game={game} />}
          <DayNotes showsTimes />
        </>
      )}
    </div>
  );
}
