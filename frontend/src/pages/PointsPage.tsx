import { Link } from 'react-router';
import { describeError } from '../api/errors';
import { EarnedRow } from '../components/EarnedRow';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { PicksPager } from '../components/PicksPager';
import { PointsSummary } from '../components/PointsSummary';
import { WayBack } from '../components/WayBack';
import { formatCount } from '../lib/botReport';
import { usePicksPage } from '../lib/usePicksPage';
import { useVisibleRefresh } from '../lib/useVisibleRefresh';
import { useReturnToPlace } from '../lib/wayBack';

const REFRESH_MS = 5 * 60_000;

export function PointsPage() {
  const { page, data, summary, error, refresh } = usePicksPage(true);
  // Every finished game can add points.
  useVisibleRefresh(refresh, REFRESH_MS);
  // Coming back from a game.
  useReturnToPlace(data !== undefined);

  return (
    <>
      <title>My points | Pick & Roll</title>
      <div className="hero">
        <WayBack first={{ path: '/picks', label: 'My picks' }} firstOnly />
        <div className="hero-split">
          <h1>My points</h1>
          <div className="hero-total">
            {summary && (
              <p className="hero-points">
                {formatCount(summary.points)} {summary.points === 1 ? 'point' : 'points'}
              </p>
            )}
          </div>
        </div>
        <p className="hero-date">Only the games that gave you points.</p>
      </div>

      {summary && summary.points > 0 && (
        <PointsSummary sources={summary.sources} total={summary.points} />
      )}
      {!data && error === null && <Loading label="Loading your points" />}
      {!data && error !== null && <ErrorNotice error={error} onRetry={() => void refresh()} />}
      {data && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This page may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}

      {data?.points === 0 && (
        <div className="notice">
          <h2>No points yet</h2>
          <p>
            Your first correct pick brings 10 points. The game then shows up here, with any bonus it
            earned.
          </p>
          <Link className="button" to="/">
            Pick tonight's games
          </Link>
        </div>
      )}
      {data && data.points > 0 && data.games.length === 0 && (
        <div className="notice">
          <h2>There are no games on this page</h2>
          <Link className="button" to="/points">
            Go to your newest points
          </Link>
        </div>
      )}
      {data && data.points > 0 && data.games.length > 0 && (
        <>
          <ol className="pick-list" aria-label="Games that gave you points, newest first">
            {data.games.map((game, index) => (
              <EarnedRow key={game.id} game={game} isFirst={index < 4} />
            ))}
          </ol>
          <PicksPager path="/points" page={page} data={data} />
        </>
      )}
    </>
  );
}
