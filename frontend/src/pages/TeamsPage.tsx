import { Link, useSearchParams } from 'react-router';
import { listTeams } from '../api/client';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { TeamLogo } from '../components/RoundImage';
import { WayBack } from '../components/WayBack';
import { useLoad } from '../lib/useLoad';

export function TeamsPage() {
  const { data: teams, error, refresh } = useLoad(listTeams);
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

      {teams?.length === 0 && (
        <div className="notice">
          <h2>No teams have loaded yet</h2>
          <button type="button" className="button" onClick={() => void refresh()}>
            Check again
          </button>
        </div>
      )}
      {teams && teams.length > 0 && (
        <>
          <ul className="team-list">
            {found?.map((team, index) => (
              <li key={team.id}>
                <Link to={`/teams/${encodeURIComponent(team.id)}`}>
                  <TeamLogo team={team} lazy={index >= 10} />
                  <span className="team-code" aria-hidden="true">
                    {team.abbreviation}
                  </span>
                  <span>{team.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
