import { useCallback, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router';
import { getTeam } from '../api/client';
import { ApiError, describeError } from '../api/errors';
import type { TeamPage as TeamPageData } from '../api/types';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { TeamLogo } from '../components/RoundImage';
import { RosterTable } from '../components/RosterTable';
import { WayBack } from '../components/WayBack';
import { formatDateTime } from '../lib/dates';
import { matchesName, searchWords } from '../lib/playerSearch';
import {
  isInjured,
  sortPlayers,
  STAT_GROUPS,
  STATS,
  summarize,
  type Direction,
  type Stat,
  type StatGroup,
} from '../lib/roster';
import { useLoad } from '../lib/useLoad';
import { useNow } from '../lib/useNow';
import { useVisibleRefresh } from '../lib/useVisibleRefresh';
import { readWayBack, useReturnToPlace, type WayBackState } from '../lib/wayBack';

export const TEAM_REFRESH_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export function TeamPage() {
  const { teamId = '' } = useParams();
  const load = useCallback((signal: AbortSignal) => getTeam(teamId, signal), [teamId]);
  const { data, error, refresh } = useLoad(load);
  useVisibleRefresh(refresh, TEAM_REFRESH_MS);
  // Coming back from a player: return to that row.
  useReturnToPlace(data !== undefined);
  const { fromGame, fromPlayer } = readWayBack(useLocation().state);
  const isUnknownTeam = error instanceof ApiError && error.status === 404;

  return (
    <>
      <title>{`${data?.team.name ?? 'Team'} | Pick & Roll`}</title>
      <div className="hero hero-team">
        <WayBack first={fromPlayer ?? fromGame ?? { path: '/teams', label: 'all teams' }} firstOnly>
          {fromGame && !fromPlayer && (
            <Link className="quiet-link" to="/teams">
              All teams
            </Link>
          )}
        </WayBack>
        {data && (
          <>
            <div className="team-title">
              <TeamLogo team={data.team} lazy={false} />
              <h1>{data.team.name}</h1>
            </div>
            <p className="hero-date">
              Record {data.wins}-{data.losses}
            </p>
            {data.players.length > 0 && <p className="overview">{summarize(data.players)}</p>}
          </>
        )}
      </div>

      {!data && !error && <Loading label="Loading the team" />}
      {!data && isUnknownTeam && (
        <div className="notice">
          <h1>We don't know that team</h1>
          <p>There is no team at this address.</p>
        </div>
      )}
      {!data && error !== null && !isUnknownTeam && (
        <ErrorNotice error={error} onRetry={() => void refresh()} />
      )}
      {data && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This page may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}

      {data?.players.length === 0 && (
        <div className="notice">
          <h2>No roster yet</h2>
          <p>We haven't loaded any players for the {data.team.name}. Check back later.</p>
        </div>
      )}
      {data && data.players.length > 0 && <Roster data={data} />}
    </>
  );
}

function Roster({ data }: { data: TeamPageData }) {
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [group, setGroup] = useState<StatGroup>('main');
  const { players, injuries_updated_at, stats_updated_at } = data;

  const column = STATS.find(({ key }) => key === params.get('sort')) ?? STATS[0]!;
  const direction: Direction = params.get('dir') === 'asc' ? 'asc' : 'desc';
  const onlyInjured = params.get('show') === 'injured';
  const query = params.get('q') ?? '';
  const words = searchWords(query);
  const searchRef = useRef<HTMLInputElement>(null);

  const found = players.filter((player) => matchesName(player, words));
  const listed = onlyInjured ? players.filter(isInjured) : players;
  const shown = sortPlayers(
    listed.filter((player) => found.includes(player)),
    column.key,
    direction,
  );
  const isFiltered = onlyInjured || words.length > 0;
  const order = `by ${column.name}, ${direction === 'desc' ? 'highest' : 'lowest'} first`;

  const { fromGame, fromPlayer } = readWayBack(location.state);
  const wayBackTo = (anchor?: string): WayBackState => ({
    fromGame,
    fromPlayer,
    fromTeam: {
      path: location.pathname + location.search + (anchor ? `#${anchor}` : ''),
      label: data.team.name,
    },
  });

  function change(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value === null) next.delete(name);
      else next.set(name, value);
    }
    // The state holds the way back to the game.
    setParams(next, { replace: true, state: location.state });
  }

  function sortBy(stat: Stat) {
    const flip = stat === column.key && direction === 'desc';
    change({ sort: stat, dir: flip ? 'asc' : null });
  }

  return (
    <>
      <section className="board" aria-label="Players">
        <InjuryReport updatedAt={injuries_updated_at} />
        <div className="roster-controls">
          <input
            ref={searchRef}
            type="search"
            aria-label="Find a player"
            placeholder="Find a player"
            autoComplete="off"
            value={query}
            onChange={({ target }) => change({ q: target.value || null })}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={onlyInjured}
              onChange={({ target }) => change({ show: target.checked ? 'injured' : null })}
            />
            Only out or questionable
          </label>
          <select
            aria-label="Averages to show"
            value={group}
            onChange={({ target }) => setGroup(target.value as StatGroup)}
          >
            {STAT_GROUPS.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <p className="roster-order" role="status">
          {shown.length > 0
            ? `${isFiltered ? `${shown.length} of ${players.length} players. ` : ''}Sorted ${order}.`
            : listed.length > 0
              ? `No player ${onlyInjured ? 'out or questionable ' : ''}matches “${query.trim()}”.`
              : injuries_updated_at === null
                ? "No injury report has loaded, so we can't say who is out."
                : 'Nobody is listed as out or questionable.'}
        </p>
        {shown.length === 0 && words.length > 0 && (
          <div className="roster-empty">
            {found.length > 0 && (
              <button
                type="button"
                className="button"
                onClick={() => {
                  change({ show: null });
                  searchRef.current?.focus();
                }}
              >
                Search the whole team
              </button>
            )}
            <button
              type="button"
              className="button"
              onClick={() => {
                change({ q: null });
                searchRef.current?.focus();
              }}
            >
              Clear search
            </button>
          </div>
        )}
        {shown.length > 0 && (
          <RosterTable
            players={shown}
            caption={`${data.team.name} players, sorted ${order}`}
            group={group}
            stat={column.key}
            direction={direction}
            onSort={sortBy}
            statsLoaded={stats_updated_at !== null}
            wayBackTo={wayBackTo}
          />
        )}
        <p className="roster-edge">
          The{' '}
          <Link to="/bot" state={wayBackTo()}>
            Sixth Man
          </Link>{' '}
          doesn't look at injuries, so this is your edge.
        </p>
      </section>
      <div className="painted">
        <p>
          Averages are per game this season
          {stats_updated_at
            ? `, updated ${formatDateTime(stats_updated_at)}.`
            : ', and none have loaded yet.'}
        </p>
        <Link className="quiet-link" to="/teams">
          All teams
        </Link>
      </div>
    </>
  );
}

function InjuryReport({ updatedAt }: { updatedAt: string | null }) {
  const now = useNow(60_000);
  if (updatedAt === null) {
    return (
      <p className="report-warning">
        <b>No injury report has loaded,</b> so we don't know who can play.
      </p>
    );
  }
  const updated = `Injuries updated ${formatDateTime(updatedAt, { weekday: false })}`;
  if (now - Date.parse(updatedAt) <= DAY_MS) return <p>{updated}</p>;
  return (
    <p className="report-warning">
      <b>This report is more than 24 hours old.</b> {updated} and may be wrong.
    </p>
  );
}
