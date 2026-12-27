import { useCallback, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { listMyPicks } from '../api/client';
import { describeError } from '../api/errors';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { PickRow } from '../components/PickRow';
import { PointSources } from '../components/PointSources';
import { WayBack } from '../components/WayBack';
import { formatCount } from '../lib/botReport';
import { useLoad } from '../lib/useLoad';

export const PAGE_SIZE = 20;

export function MyPicksPage() {
  const [params] = useSearchParams();
  const page = Math.max(1, Math.min(1_000_000, Math.trunc(Number(params.get('page'))) || 1));
  const offset = (page - 1) * PAGE_SIZE;
  const load = useCallback(
    (signal: AbortSignal) => listMyPicks({ limit: PAGE_SIZE, offset }, signal),
    [offset],
  );
  const { data, error, refresh } = useLoad(load);
  // Both numbers are about all picks, so they stay while another page loads.
  const [lastPage, setLastPage] = useState(data);
  if (data && data !== lastPage) setLastPage(data);
  const summary = data ?? lastPage;
  const linkTo = (target: number) => (target === 1 ? '/picks' : `/picks?page=${target}`);

  return (
    <>
      <title>My picks | Pick & Roll</title>
      <div className="hero">
        <WayBack />
        <div className="hero-split">
          <h1>My picks</h1>
          <div className="hero-total">
            {summary && (
              <>
                <p className="hero-points">
                  {formatCount(summary.points)} {summary.points === 1 ? 'point' : 'points'}
                </p>
                <p>
                  from {formatCount(summary.total)} locked {summary.total === 1 ? 'pick' : 'picks'}
                </p>
              </>
            )}
          </div>
        </div>
        <Link className="hero-link" to="/stats">
          See my stats
        </Link>
      </div>

      {/* An older backend doesn't send the sources. */}
      {summary && summary.total > 0 && summary.sources && (
        <PointSources sources={summary.sources} total={summary.points} />
      )}
      {!data && !error && <Loading label="Loading your picks" />}
      {!data && error !== null && <ErrorNotice error={error} onRetry={() => void refresh()} />}
      {data && error !== null && (
        <p className="notice notice-slim" role="status">
          {describeError(error)}
        </p>
      )}

      {data?.total === 0 && (
        <div className="notice">
          <h2>No picks yet</h2>
          <p>Lock in a winner and it will show up here, with the points it earns.</p>
          <Link className="button" to="/">
            Pick tonight's games
          </Link>
        </div>
      )}
      {data && data.total > 0 && data.games.length === 0 && (
        <div className="notice">
          <h2>There are no picks on this page</h2>
          <Link className="button" to="/picks">
            Go to your newest picks
          </Link>
        </div>
      )}
      {data && data.games.length > 0 && (
        <>
          <ol className="pick-list" aria-label="Your picks, newest first">
            {data.games.map((game, index) => (
              <PickRow key={game.id} game={game} isFirst={index < 4} />
            ))}
          </ol>
          {data.total > PAGE_SIZE && (
            <nav className="painted pager" aria-label="Pages">
              {page > 1 && <Link to={linkTo(page - 1)}>Newer picks</Link>}
              <span>
                {offset + 1} to {offset + data.games.length} of {data.total}
              </span>
              {offset + data.games.length < data.total && (
                <Link to={linkTo(page + 1)}>Older picks</Link>
              )}
            </nav>
          )}
        </>
      )}
    </>
  );
}
