import { Link } from 'react-router';
import { describeError } from '../api/errors';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { PickRow } from '../components/PickRow';
import { PicksPager } from '../components/PicksPager';
import { PointSources } from '../components/PointSources';
import { WayBack } from '../components/WayBack';
import { formatCount } from '../lib/botReport';
import { usePicksPage } from '../lib/usePicksPage';

export function MyPicksPage() {
  const { page, data, summary, error, refresh } = usePicksPage(false);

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
        <div className="hero-links">
          <Link className="hero-link" to="/stats">
            See my stats
          </Link>
          <Link className="hero-link" to="/points">
            See my points
          </Link>
        </div>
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
          <PicksPager path="/picks" page={page} data={data} />
        </>
      )}
    </>
  );
}
