import { useCallback } from 'react';
import { useParams } from 'react-router';
import { getStandings } from '../api/client';
import { ApiError, describeError, ValidationError } from '../api/errors';
import type { StandingRow, Standings } from '../api/types';
import { ErrorNotice } from '../components/ErrorNotice';
import { InviteCode } from '../components/InviteCode';
import { Loading } from '../components/Loading';
import { WayBack } from '../components/WayBack';
import { formatCount } from '../lib/botReport';
import { formatDateTime } from '../lib/dates';
import { countPeople, hasResults } from '../lib/leagues';
import { useLoad } from '../lib/useLoad';
import { useVisibleRefresh } from '../lib/useVisibleRefresh';
import { leagueAnchor } from '../lib/wayBack';

const REFRESH_MS = 5 * 60_000;

export function LeaguePage() {
  const { leagueId = '' } = useParams();
  const load = useCallback((signal: AbortSignal) => getStandings(leagueId, signal), [leagueId]);
  const { data, error, refresh } = useLoad(load);
  // The table changes with every finished game.
  useVisibleRefresh(refresh, REFRESH_MS);
  // An address like /leagues/abc is no league either.
  const isUnknown =
    error instanceof ValidationError || (error instanceof ApiError && error.status === 404);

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
            <h1>{data.league.name}</h1>
            <p className="hero-date">{countPeople(data.league.member_count)} and the Sixth Man</p>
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
        </div>
      )}
    </>
  );
}

function Table({ standings }: { standings: Standings }) {
  const { league, rows } = standings;
  return (
    <section className="board" aria-labelledby="table">
      <h2 id="table">Table</h2>
      {!hasResults(standings) && (
        <p className="form-note">
          <b>No game has counted yet.</b> Points appear when the first game that starts after the
          league was created is final.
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
        Ranked by points. Only games that start after the league was created (
        {formatDateTime(league.created_at)}) count. Picks are those of finished games.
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
