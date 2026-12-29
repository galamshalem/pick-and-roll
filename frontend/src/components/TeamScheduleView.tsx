import { useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { ApiError, describeError, ValidationError } from '../api/errors';
import type { TeamSchedule } from '../api/types';
import { byMonth, isEarlier, splitSchedule } from '../lib/teamSchedule';
import { useNow } from '../lib/useNow';
import { useTeamSchedule } from '../lib/useTeamSchedule';
import { gameAnchor, schedulePath, useReturnToPlace } from '../lib/wayBack';
import { DayNotes } from './DayNotes';
import { ErrorNotice } from './ErrorNotice';
import { GameBox } from './GameBox';
import { Loading } from './Loading';
import { TeamLogo } from './RoundImage';
import { WayBack } from './WayBack';

/** All games of one team, on Vote. A pick is made on the page of a game, as always. */
export function TeamScheduleView({ teamId }: { teamId: string }) {
  // The server has no others, and `..` would be another address there.
  return /^[\w-]+$/.test(teamId) ? <KnownId teamId={teamId} /> : <UnknownTeam />;
}

function UnknownTeam() {
  return (
    <>
      <title>Unknown team | Pick & Roll</title>
      <div className="hero hero-team">
        <WayBack />
      </div>
      <div className="notice">
        <h1>We don't know that team</h1>
        <p>There is no team at this address. Search for one on Vote.</p>
      </div>
    </>
  );
}

function KnownId({ teamId }: { teamId: string }) {
  const { schedule, error, refresh } = useTeamSchedule(teamId);
  const isUnknown =
    error instanceof ValidationError || (error instanceof ApiError && error.status === 404);
  if (!schedule && isUnknown) return <UnknownTeam />;

  return (
    <>
      <title>{`${schedule ? `${schedule.team.name} games` : 'Games'} | Pick & Roll`}</title>
      <div className="hero hero-team">
        <WayBack />
        {schedule && (
          <div className="team-title">
            <TeamLogo team={schedule.team} lazy={false} />
            <h1>{schedule.team.name}</h1>
          </div>
        )}
      </div>

      {!schedule && error === null && <Loading label="Loading games" />}
      {!schedule && error !== null && <ErrorNotice error={error} onRetry={() => void refresh()} />}
      {schedule && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>These games may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}
      {schedule?.games.length === 0 && (
        <div className="notice">
          <h2>No games yet</h2>
          <p>We don't have any games of the {schedule.team.name}. Check back later.</p>
        </div>
      )}
      {schedule && schedule.games.length > 0 && <Games schedule={schedule} />}
    </>
  );
}

function Games({ schedule: { team, games, is_complete } }: { schedule: TeamSchedule }) {
  const now = useNow(10_000);
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const { coming, earlier } = splitSchedule(games, now);

  // Coming back from a game that has ended meanwhile: it is on the other list now. Only looked up on
  // arrival, so the page doesn't change under somebody who stays on it.
  const [returned] = useState(() => {
    const game = hash ? games.find(({ id }) => hash === `#${gameAnchor(id)}`) : undefined;
    return game && { hash, isEarlier: isEarlier(game, now) };
  });
  const showsEarlier =
    returned?.hash === hash ? returned.isEarlier : params.get('show') === 'earlier';
  useReturnToPlace(true);

  const shown = showsEarlier ? earlier : coming;
  // The first screen loads its logos at once, all others when they come near.
  const first = new Set(shown.slice(0, 6));
  const lists = [
    { label: 'Coming games', count: coming.length, isShown: !showsEarlier, to: '' },
    { label: 'Earlier games', count: earlier.length, isShown: showsEarlier, to: '&show=earlier' },
  ];

  return (
    <>
      <nav className="schedule-lists" aria-label="Which games">
        {lists.map(({ label, count, isShown, to }) => (
          <Link
            key={label}
            to={`${schedulePath(team.id)}${to}`}
            replace
            aria-current={isShown ? 'true' : undefined}
          >
            {label} ({count})
          </Link>
        ))}
      </nav>
      {!showsEarlier && !is_complete && (
        <p className="painted schedule-note">Later games may be missing here.</p>
      )}
      {shown.length === 0 && (
        <div className="notice">
          <h2>{showsEarlier ? 'No earlier games' : 'No coming games'}</h2>
          <p>
            {showsEarlier
              ? 'Games come here when they are over.'
              : "We don't know of any more games of this team."}
          </p>
        </div>
      )}
      {byMonth(shown).map(({ key, name, games }) => (
        <section key={key} className="schedule-month" aria-labelledby={`month-${key}`}>
          <h2 id={`month-${key}`}>{name}</h2>
          <ul className="game-grid" aria-labelledby={`month-${key}`}>
            {games.map((game) => (
              <li key={game.id}>
                <GameBox
                  game={game}
                  now={now}
                  isFirst={first.has(game)}
                  list={`${team.abbreviation} games`}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <DayNotes showsTimes={shown.length > 0} />
    </>
  );
}
