import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { getPlayer } from '../api/client';
import { ApiError, describeError } from '../api/errors';
import type { Career, PlayerPage as PlayerPageData } from '../api/types';
import { AllTimePlaces } from '../components/AllTimePlaces';
import { AvailabilityLabel } from '../components/AvailabilityLabel';
import { CareerStats } from '../components/CareerStats';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { CareerTeamLogo, PlayerPhoto } from '../components/RoundImage';
import { WayBack } from '../components/WayBack';
import {
  formatDraft,
  formatHeight,
  formatPeriods,
  formatWeight,
  joinSeasons,
  times,
} from '../lib/career';
import { formatDateTime } from '../lib/dates';
import { useLoad } from '../lib/useLoad';
import { useVisibleRefresh } from '../lib/useVisibleRefresh';
import { playerAnchor, readWayBack } from '../lib/wayBack';

const REFRESH_MS = 5 * 60_000;

export function PlayerPage() {
  const { playerId = '' } = useParams();
  const load = useCallback((signal: AbortSignal) => getPlayer(playerId, signal), [playerId]);
  const { data: player, error, refresh } = useLoad(load);
  const hasLoaded = player !== undefined;
  // The first answer can take seconds, so coming back to the tab must not start it again.
  useVisibleRefresh(
    useCallback(async () => {
      if (hasLoaded) await refresh();
    }, [hasLoaded, refresh]),
    REFRESH_MS,
  );
  const isUnknownPlayer = error instanceof ApiError && error.status === 404;

  const { fromGame, fromTeam, fromList } = readWayBack(useLocation().state);
  // The team page keeps its own way back to the game.
  const first = fromTeam
    ? { ...fromTeam, state: { fromGame } }
    : (fromList ??
      (player && {
        path: `${teamPath(player)}#${playerAnchor(player.id)}`,
        label: player.team.name,
      }));

  return (
    <>
      <title>{`${player?.name ?? 'Player'} | Pick & Roll`}</title>
      {/* Opened directly, the way back is the player's team, which the answer names. */}
      {(first || error !== null) && (
        <div className="hero hero-team">
          <WayBack first={first} firstOnly />
          {player && (
            <div className="player-title">
              <h1>{player.name}</h1>
              <AllTimePlaces places={player.all_time} />
              <PlayerPhoto player={player} lazy={false} />
              <div className="player-now">
                <p>
                  {[player.jersey !== null && `#${player.jersey}`, player.position]
                    .filter(Boolean)
                    .join(' ')}
                </p>
                <Link
                  className="quiet-link"
                  to={teamPath(player)}
                  state={{ fromGame: fromGame ?? fromList }}
                >
                  {player.team.name}
                </Link>
              </div>
              <p className="player-status">
                <AvailabilityLabel availability={player.availability} />
              </p>
            </div>
          )}
        </div>
      )}

      {!player && !error && (
        <Loading label="Fetching the player's career. The first visit can take a few seconds" />
      )}
      {!player && isUnknownPlayer && (
        <div className="notice">
          <h1>We don't know that player</h1>
          <p>Nobody on a current NBA roster has this address.</p>
        </div>
      )}
      {!player && error !== null && !isUnknownPlayer && (
        <ErrorNotice error={error} onRetry={() => void refresh()} />
      )}
      {player && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This page may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}
      {player && <CareerPart player={player} refresh={refresh} />}
    </>
  );
}

const teamPath = ({ team }: PlayerPageData) => `/teams/${encodeURIComponent(team.id)}`;

function CareerPart({
  player: { career, career_updated_at },
  refresh,
}: {
  player: PlayerPageData;
  refresh: () => Promise<void>;
}) {
  const [isTrying, setIsTrying] = useState(false);
  const partRef = useRef<HTMLDivElement>(null);

  async function tryAgain() {
    if (isTrying) return;
    setIsTrying(true);
    await refresh();
    setIsTrying(false);
    // The button may be gone now, and the keyboard's place with it.
    partRef.current?.focus({ preventScroll: true });
  }

  return (
    <div className="player-page" ref={partRef} tabIndex={-1}>
      {career ? (
        <>
          <Facts career={career} />
          <Honours career={career} />
          <Teams teams={career.teams} />
          <CareerStats career={career} />
          {career_updated_at && (
            <div className="painted">
              <p>Career updated {formatDateTime(career_updated_at)}.</p>
            </div>
          )}
        </>
      ) : (
        <div className="notice" role="status">
          <h2>The career is missing right now</h2>
          <p>We couldn't fetch the seasons, teams, titles and awards. What we do know is above.</p>
          <button
            type="button"
            className="button"
            aria-disabled={isTrying}
            onClick={() => void tryAgain()}
          >
            {isTrying ? 'Trying…' : 'Try again'}
          </button>
        </div>
      )}
    </div>
  );
}

function Facts({ career }: { career: Career }) {
  const { joined, seasons_played, draft, age, height_inches, weight_pounds, birthplace } = career;
  const facts: [string, ReactNode][] = [
    ['Joined the NBA', joined ?? 'No NBA game yet'],
    ['Seasons played', seasons_played],
    ['Draft', draft ? formatDraft(draft) : 'None listed'],
    ['Age', age ?? 'Not known'],
    ['Height', height_inches === null ? 'Not known' : formatHeight(height_inches)],
    ['Weight', weight_pounds === null ? 'Not known' : formatWeight(weight_pounds)],
    ['Born in', birthplace ?? 'Not known'],
  ];
  return (
    <section className="board" aria-label="About the player">
      <dl className="facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Honours({ career: { titles, awards } }: { career: Career }) {
  const nba = awards.filter(({ college }) => !college);
  const college = awards.filter(({ college }) => college);
  return (
    <section className="board honours" aria-labelledby="honours">
      <h2 id="honours">Titles and awards</h2>
      {titles.length > 0 && (
        <div className="titles">
          <h3>{times(titles.length, 'NBA champion')}</h3>
          <ul>
            {titles.map(({ season, team }) => (
              <li key={season}>
                <b>{season}</b> {team}
              </li>
            ))}
          </ul>
        </div>
      )}
      {titles.length === 0 && (
        <p className="quiet">
          {nba.length === 0 ? 'No NBA titles or awards yet.' : 'No NBA titles yet.'}
        </p>
      )}
      {nba.length > 0 && <AwardList awards={nba} />}
      {college.length > 0 && (
        <div className="college-awards">
          <h3>College awards</h3>
          <AwardList awards={college} />
        </div>
      )}
      <p className="small-print">
        A title counts when the player played for the champion in the playoffs.
        {awards.some(({ name }) => name === 'All-Star') &&
          ' All-Star counts every time the player was chosen, also without playing in the game.'}
      </p>
    </section>
  );
}

function AwardList({ awards }: { awards: Career['awards'] }) {
  return (
    <ul className="awards">
      {awards.map(({ name, seasons }) => (
        <li key={name}>
          <b>{times(seasons.length, name)}</b>{' '}
          {joinSeasons(seasons).map((part, index, parts) => (
            <span key={part}>
              {part}
              {index < parts.length - 1 && ', '}
            </span>
          ))}
        </li>
      ))}
    </ul>
  );
}

function Teams({ teams }: { teams: Career['teams'] }) {
  return (
    <section className="board" aria-labelledby="career-teams">
      <h2 id="career-teams">Teams</h2>
      {teams.length === 0 ? (
        <p className="quiet">No NBA games for a team yet.</p>
      ) : (
        <ul className="career-teams">
          {teams.map((team) => (
            <li key={team.name}>
              <CareerTeamLogo team={team} />
              <span>
                <b>{team.name}</b>
                {team.periods.length > 0 && (
                  <>
                    {' '}
                    <span className="years">{formatPeriods(team.periods)}</span>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
