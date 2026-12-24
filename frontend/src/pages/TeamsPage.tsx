import { Link, useSearchParams } from 'react-router';
import { listTeams } from '../api/client';
import { describeError } from '../api/errors';
import type { TeamStanding, TeamSummary } from '../api/types';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { TeamLogo } from '../components/RoundImage';
import { WayBack } from '../components/WayBack';
import { useLoad } from '../lib/useLoad';
import { useVisibleRefresh } from '../lib/useVisibleRefresh';

const REFRESH_MS = 5 * 60_000;
const CONFERENCES = [
  { key: 'east', label: 'East' },
  { key: 'west', label: 'West' },
] as const;

export function TeamsPage() {
  const { data: teams, error, refresh } = useLoad(listTeams);
  // The order changes with every finished game.
  useVisibleRefresh(refresh, REFRESH_MS);
  const [params, setParams] = useSearchParams();
  const query = params.get('q') ?? '';
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = teams?.filter(({ name, abbreviation }) => {
    const text = `${name} ${abbreviation}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });

  return (
    <>
      <title>Teams | Pick & Roll</title>
      <div className="hero">
        <WayBack />
        <h1>Teams</h1>
        <p className="hero-date">See who is playing, how well, and who is hurt.</p>
        {teams && teams.length > 0 && (
          <div className="team-search">
            <label htmlFor="team-search">Find a team</label>
            <input
              id="team-search"
              type="search"
              autoComplete="off"
              value={query}
              onChange={({ target }) =>
                setParams(target.value === '' ? {} : { q: target.value }, { replace: true })
              }
            />
            <p role="status">
              {words.length > 0 &&
                (found?.length === 0
                  ? 'No team matches. Try a city, a nickname or letters like NY.'
                  : `${found?.length} of ${teams.length} teams`)}
            </p>
          </div>
        )}
      </div>

      {!teams && !error && <Loading label="Loading teams" />}
      {!teams && error !== null && <ErrorNotice error={error} onRetry={() => void refresh()} />}

      {teams && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This page may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}

      {teams?.length === 0 && (
        <div className="notice">
          <h2>No teams have loaded yet</h2>
          <button type="button" className="button" onClick={() => void refresh()}>
            Check again
          </button>
        </div>
      )}
      {found &&
        found.length > 0 &&
        (hasStandings(found) ? <Standings teams={found} /> : <PlainList teams={found} />)}
    </>
  );
}

/** False for the answer of a backend from before the standings. */
function hasStandings(teams: TeamStanding[] | TeamSummary[]): teams is TeamStanding[] {
  return teams.every((team) => 'conference' in team);
}

const teamPath = ({ id }: TeamSummary) => `/teams/${encodeURIComponent(id)}`;

/** Places and order are the server's, also while a search hides some of the teams. */
function Standings({ teams }: { teams: TeamStanding[] }) {
  return (
    <>
      <div className="conferences">
        {CONFERENCES.map(({ key, label }) => {
          const listed = teams.filter(({ conference }) => conference === key);
          return (
            <section key={key} className="conference" aria-labelledby={`conference-${key}`}>
              <h2 id={`conference-${key}`}>{label}</h2>
              {listed.length === 0 ? (
                <p>No match</p>
              ) : (
                <ol aria-labelledby={`conference-${key}`}>
                  {listed.map((team, index) => (
                    <li key={team.id} value={team.rank}>
                      <Link to={teamPath(team)}>
                        <span className="standing-place">
                          <span className="visually-hidden">Place</span> {team.rank}
                        </span>{' '}
                        <TeamLogo team={team} lazy={index >= 8} />
                        <span className="team-code" aria-hidden="true">
                          {team.abbreviation}
                        </span>
                        <span className="standing-name">{team.name}</span>{' '}
                        <span className="standing-record">
                          <span className="visually-hidden">Record</span> {team.wins}-{team.losses}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          );
        })}
      </div>
      <div className="painted">
        <p>
          Ordered by winning percentage. Teams with the same percentage share a place; the NBA's own
          tie-break rules are not used.
        </p>
      </div>
    </>
  );
}

function PlainList({ teams }: { teams: TeamSummary[] }) {
  return (
    <ul className="team-list">
      {teams.map((team, index) => (
        <li key={team.id}>
          <Link to={teamPath(team)}>
            <TeamLogo team={team} lazy={index >= 10} />
            <span className="team-code" aria-hidden="true">
              {team.abbreviation}
            </span>
            <span>{team.name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
