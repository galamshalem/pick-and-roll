import { useCallback, useEffect, useRef } from 'react';
import { useNavigate, useParams } from 'react-router';
import { getStandings } from '../api/client';
import { ApiError, describeError, ValidationError } from '../api/errors';
import type { League, StandingRow, Standings } from '../api/types';
import { ErrorNotice } from '../components/ErrorNotice';
import { InviteCode } from '../components/InviteCode';
import { LeagueTitle } from '../components/LeagueTitle';
import { Loading } from '../components/Loading';
import { ManageLeague } from '../components/ManageLeague';
import { WayBack } from '../components/WayBack';
import { formatCount } from '../lib/botReport';
import { formatDateTime } from '../lib/dates';
import { MOST_PEOPLE } from '../lib/leagueLimits';
import { goneMessage, hasResults } from '../lib/leagues';
import { useLoad } from '../lib/useLoad';
import { useVisibleRefresh } from '../lib/useVisibleRefresh';
import { leagueAnchor } from '../lib/wayBack';

const REFRESH_MS = 5 * 60_000;

export function LeaguePage() {
  const { leagueId = '' } = useParams();
  const load = useCallback((signal: AbortSignal) => getStandings(leagueId, signal), [leagueId]);
  const { data: loaded, error, refresh, update, cancelRefresh } = useLoad(load);
  // The table changes with every finished game.
  useVisibleRefresh(refresh, REFRESH_MS);
  // An address like /leagues/abc is no league either.
  const isUnknown =
    error instanceof ValidationError || (error instanceof ApiError && error.status === 404);
  // Deleted, or I left it somewhere else: then an old table would be wrong, not just old.
  const data = isUnknown ? undefined : loaded;

  const navigate = useNavigate();
  // An answer can arrive when I am already on another page, and must not take me away from it.
  const isHere = useRef(false);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, [leagueId]);
  function leavePage(message: string) {
    // Replaces this address, so Back doesn't lead to a league that is gone.
    if (isHere.current) void navigate('/leagues', { replace: true, state: goneMessage(message) });
  }
  function showChanged(league: League) {
    // A refresh on its way may still have the old name or picture.
    cancelRefresh();
    update((before) => ({ ...before, league }));
  }

  return (
    <>
      <title>{`${data?.league.name ?? 'League'} | Pick & Roll`}</title>
      <div className="hero hero-league">
        <WayBack
          first={{
            path: `/leagues${data ? `#${leagueAnchor(data.league.id)}` : ''}`,
            label: 'Leagues',
          }}
          firstOnly
        />
        {data && (
          <>
            <LeagueTitle
              key={data.league.id}
              league={data.league}
              onChanged={showChanged}
              onGone={leavePage}
              onReload={() => void refresh()}
            />
            <p className="hero-date">
              {data.league.member_count} of {MOST_PEOPLE} people and the Sixth Man
            </p>
            <p>Created {formatDateTime(data.league.created_at, { weekday: false, year: true })}</p>
          </>
        )}
      </div>

      {!data && error === null && <Loading label="Loading the league" />}
      {!data && isUnknown && (
        <div className="notice">
          <h1>We can't show this league</h1>
          <p>It doesn't exist, or you aren't in it. Join with its code on your Leagues page.</p>
        </div>
      )}
      {!data && error !== null && !isUnknown && (
        <ErrorNotice error={error} onRetry={() => void refresh()} />
      )}
      {data && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This table may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}

      {data && (
        <div className="league">
          <Table standings={data} />
          <InviteCode code={data.league.invite_code} />
          <ManageLeague
            key={data.league.id}
            league={data.league}
            onRenamed={showChanged}
            onGone={leavePage}
            onReload={() => void refresh()}
          />
        </div>
      )}
    </>
  );
}

function Table({ standings }: { standings: Standings }) {
  const { rows } = standings;
  return (
    <section className="board" aria-labelledby="table">
      <h2 id="table">Table</h2>
      {!hasResults(standings) && (
        <p className="form-note">
          <b>No finished picks yet.</b> Points appear when the first picked game is final.
        </p>
      )}
      <table className="league-table" aria-labelledby="table">
        <thead>
          <tr>
            <th scope="col">
              <span aria-hidden="true">#</span>
              <span className="visually-hidden">Place</span>
            </th>
            <th scope="col">Name</th>
            <th scope="col">Points</th>
            <th scope="col">Picks</th>
            <th scope="col">Correct</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row key={`${row.is_bot} ${row.username}`} row={row} />
          ))}
        </tbody>
      </table>
      <p className="small-print">
        Ranked by points. All picks of finished games count, also those from before the league was
        created.
      </p>
    </section>
  );
}

function Row({ row: { rank, username, is_bot, is_me, record } }: { row: StandingRow }) {
  const { points, correct, wrong, accuracy } = record;
  return (
    <tr className={is_bot ? 'row-bot' : is_me ? 'row-me' : undefined}>
      <td>{rank}</td>
      <th scope="row">
        {username}
        {is_me && (
          <>
            {' '}
            <span className="label label-mine">You</span>
          </>
        )}
      </th>
      <td className="league-points">{formatCount(points)}</td>
      <td>{formatCount(correct + wrong)}</td>
      <td>
        {accuracy === null ? (
          <>
            <span aria-hidden="true">–</span>
            <span className="visually-hidden">No finished picks</span>
          </>
        ) : (
          `${Math.round(accuracy * 100)}%`
        )}
      </td>
    </tr>
  );
}
