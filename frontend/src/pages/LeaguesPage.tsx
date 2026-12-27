import { Link } from 'react-router';
import { createLeague, joinLeague, listMyLeagues } from '../api/client';
import { describeError } from '../api/errors';
import { ErrorNotice } from '../components/ErrorNotice';
import { LeagueForm } from '../components/LeagueForm';
import { Loading } from '../components/Loading';
import { WayBack } from '../components/WayBack';
import { countPeople, inviteCodeProblem, leagueNameProblem } from '../lib/leagues';
import { useLoad } from '../lib/useLoad';
import { useVisibleRefresh } from '../lib/useVisibleRefresh';
import { leagueAnchor, leaguePath, useMarkPlace, useReturnToPlace } from '../lib/wayBack';

const REFRESH_MS = 5 * 60_000;

export function LeaguesPage() {
  const { data: leagues, error, refresh } = useLoad(listMyLeagues);
  useVisibleRefresh(refresh, REFRESH_MS);
  const markPlace = useMarkPlace();
  // Coming back from a league: return to that row.
  useReturnToPlace(leagues !== undefined);

  return (
    <>
      <title>Leagues | Pick & Roll</title>
      <div className="hero">
        <WayBack />
        <h1>Leagues</h1>
        <p className="hero-date">Your picks against your friends' and the Sixth Man's.</p>
      </div>

      {!leagues && error === null && <Loading label="Loading your leagues" />}
      {!leagues && error !== null && <ErrorNotice error={error} onRetry={() => void refresh()} />}
      {leagues && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This page may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}

      <div className="leagues">
        {leagues?.length === 0 && (
          <section className="board" aria-labelledby="no-leagues">
            <h2 id="no-leagues">You aren't in a league yet</h2>
            <p>
              A league is a table for you and your friends: everybody picks games as usual, and the
              one with the most points leads. Create one and send its code to your friends, or join
              with a code you got.
            </p>
          </section>
        )}
        {leagues && leagues.length > 0 && (
          <ul className="league-list" aria-label="My leagues">
            {leagues.map(({ id, name, member_count }) => (
              <li key={id}>
                <Link
                  id={leagueAnchor(id)}
                  to={leaguePath(id)}
                  onClick={markPlace(leagueAnchor(id))}
                >
                  <span className="league-name">{name}</span>{' '}
                  <span className="league-people">{countPeople(member_count)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <LeagueForm
          title="Create a league"
          label="League name"
          name="name"
          hint="Up to 50 characters. You get a code for your friends."
          button="Create league"
          busy="Creating…"
          check={leagueNameProblem}
          send={createLeague}
        />
        <LeagueForm
          title="Join a league"
          label="Code"
          name="invite_code"
          hint="8 letters and digits. Capitals, spaces and hyphens don't matter."
          button="Join league"
          busy="Joining…"
          check={inviteCodeProblem}
          send={joinLeague}
        />
      </div>
    </>
  );
}
