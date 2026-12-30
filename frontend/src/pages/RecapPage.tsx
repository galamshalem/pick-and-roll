import { Link, useSearchParams } from 'react-router';
import { describeError } from '../api/errors';
import type { Recap } from '../api/types';
import { DayLinks } from '../components/DayLinks';
import { ErrorNotice } from '../components/ErrorNotice';
import { Loading } from '../components/Loading';
import { RecapGame, RecapLine } from '../components/RecapGame';
import { WayBack } from '../components/WayBack';
import { formatGameDate, isGameDate } from '../lib/dates';
import { hasFinished, isLatest, myDay } from '../lib/recap';
import { useNow } from '../lib/useNow';
import { useRecap } from '../lib/useRecap';
import { useToday } from '../lib/useToday';
import { recapPath, useReturnToPlace } from '../lib/wayBack';

export function RecapPage() {
  const date = useSearchParams()[0].get('date');
  if (date !== null && !isGameDate(date)) {
    return (
      <div className="hero">
        <title>Unknown day | Pick & Roll</title>
        <WayBack />
        <h1>That day doesn't exist</h1>
        <p className="hero-date">The date in the address should look like 2026-12-25.</p>
        <Link className="hero-link recap-latest" to="/recap">
          Latest recap
        </Link>
      </div>
    );
  }
  return <DayView date={date} />;
}

/** What happened in the games of one day. Without a date the server chooses the newest one. */
function DayView({ date }: { date: string | null }) {
  const { recap, isLoading, error, refresh } = useRecap(date);
  const today = useToday();
  useReturnToPlace(recap !== undefined && !isLoading);

  // The date, the arrows and the games always belong to the same day.
  const shown = recap?.date ?? date;
  const isHere = recap ? isLatest(recap) : date === null;

  return (
    <>
      <title>{`${isHere || !shown ? 'Recap' : `Recap of ${formatGameDate(shown)}`} | Pick & Roll`}</title>
      <div className="hero">
        <WayBack />
        <h1>Recap</h1>
        <p className="hero-date" aria-live="polite">
          {shown && formatGameDate(shown, 'full')}
        </p>
        <DayLinks
          shown={shown}
          today={today}
          previous={recap?.previous_date ?? null}
          next={recap?.next_date ?? null}
          home={{ label: 'Latest', path: '/recap', isHere }}
          pathOf={recapPath}
        />
      </div>

      {!recap && isLoading && <Loading label="Loading the recap" />}
      {!recap && error !== null && <ErrorNotice error={error} onRetry={() => void refresh()} />}
      {recap && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>This recap may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}
      {recap && (
        <div aria-busy={isLoading}>
          <Day recap={recap} />
        </div>
      )}
    </>
  );
}

function Day({ recap }: { recap: Recap }) {
  const now = useNow(10_000);
  const { date, games } = recap;
  const played = games.filter(({ game }) => game.status === 'final' || game.status === 'live');
  const others = games.filter((one) => !played.includes(one));
  const mine = myDay(games);

  return (
    <>
      {mine && <p className="recap-mine">{mine}</p>}
      {played.length === 0 && <NothingPlayed recap={recap} />}
      {played.length > 0 && (
        <ul className="recap-games" aria-label="Games">
          {played.map((one, index) => (
            <li key={one.game.id}>
              <RecapGame recap={one} date={date} isFirst={index < 2} />
            </li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <section className="board recap-others" aria-labelledby="recap-others">
          <h2 id="recap-others">{played.length > 0 ? 'Other games' : 'Games of this day'}</h2>
          <ul>
            {others.map(({ game }) => (
              <RecapLine key={game.id} game={game} date={date} now={now} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function NothingPlayed({ recap }: { recap: Recap }) {
  const { games, has_schedule, previous_date, next_date } = recap;
  const isFirstOfAll = previous_date === null && next_date === null && !hasFinished(recap);
  const [title, text] = isFirstOfAll
    ? ['No finished games yet', 'The first recap comes when a game has ended.']
    : games.length > 0
      ? ['No results on this day', 'None of its games has been played.']
      : has_schedule
        ? ['No games on this day', 'The arrows go to days with results.']
        : ['No information for this date', "We don't have the games of this date."];
  return (
    <div className="notice">
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}
