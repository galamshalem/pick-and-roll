import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router';
import { describeError } from '../api/errors';
import { ErrorNotice } from '../components/ErrorNotice';
import { DayNav } from '../components/DayNav';
import { DayNotes } from '../components/DayNotes';
import { GameBox } from '../components/GameBox';
import { useLayout } from '../components/useLayout';
import { Loading } from '../components/Loading';
import { TeamScheduleView } from '../components/TeamScheduleView';
import { TeamSearch } from '../components/TeamSearch';
import { WayBack } from '../components/WayBack';
import type { GameDay } from '../api/types';
import { formatGameDate, isGameDate, yearOf } from '../lib/dates';
import { useGameDay } from '../lib/useGameDay';
import { useMatches } from '../lib/useMatches';
import { useNow } from '../lib/useNow';
import { useToday } from '../lib/useToday';
import { useReturnToPlace } from '../lib/wayBack';

export function TonightPage() {
  const [params] = useSearchParams();
  const date = params.get('date');
  const team = params.get('team');

  // A key, so that nothing of one team stays for the next.
  if (team) return <TeamScheduleView key={team} teamId={team} />;

  if (date !== null && !isGameDate(date)) {
    return (
      <div className="hero">
        <title>Unknown day | Pick & Roll</title>
        <WayBack />
        <h1>That day doesn't exist</h1>
        <p className="hero-date">The date in the address should look like 2026-12-25.</p>
      </div>
    );
  }
  return <GameDayView date={date} />;
}

/** Where the search fits beside the title. A date is long, and all dates get the same place. */
const BESIDE_VOTE = '(min-width: 38rem)';
const BESIDE_DATE = '(min-width: 70rem)';

function GameDayView({ date }: { date: string | null }) {
  const { day, error, refresh } = useGameDay(date);
  const { setToday } = useLayout();
  const today = useToday(date !== null);
  const now = useNow(10_000);

  const serverToday = date === null ? day?.date : undefined;
  useEffect(() => {
    if (serverToday) setToday(serverToday);
  }, [serverToday, setToday]);

  // Midnight has passed in New York, and these are the games of yesterday.
  const isOld = serverToday !== undefined && today !== null && serverToday < today;
  useEffect(() => {
    if (isOld) void refresh();
  }, [isOld, refresh]);

  // Coming back from a game: return to the box the user left.
  useReturnToPlace(day !== undefined);

  const isToday = date === null || date === today;
  const shown = date ?? day?.date ?? today;
  const title = isToday ? 'Vote' : formatGameDate(date);
  const isBeside = useMatches(isToday ? BESIDE_VOTE : BESIDE_DATE);

  // In the order one sees them, for the keyboard. The keys keep the text and the focus when it changes.
  const search = <TeamSearch key="search" />;
  const days = <DayNav key="days" shown={shown} today={today} isToday={isToday} />;

  return (
    <>
      <title>{`${title} | Pick & Roll`}</title>
      <div className={isBeside ? 'hero hero-day' : 'hero'}>
        <h1>{title}</h1>
        <p className="hero-date">{isToday ? shown && formatGameDate(shown) : yearOf(date)}</p>
        {isBeside ? [search, days] : [days, search]}
      </div>

      {!day && !error && <Loading label="Loading games" />}
      {!day && error !== null && <ErrorNotice error={error} onRetry={() => void refresh()} />}
      {day && error !== null && (
        <div className="notice notice-slim" role="status">
          <p>These games may be out of date. {describeError(error)}</p>
          <button type="button" className="button" onClick={() => void refresh()}>
            Refresh
          </button>
        </div>
      )}

      {day?.games.length === 0 && !hasSchedule(day) && (
        <div className="notice">
          <h2>No information for this date</h2>
          <p>We don't have the schedule of this date.</p>
          {!isToday && (
            <Link className="button" to="/">
              Go to today
            </Link>
          )}
        </div>
      )}
      {day?.games.length === 0 && hasSchedule(day) && (
        <div className="notice">
          <h2>No games on this day</h2>
          <p>Try the next day, or look back at your picks.</p>
          <Link className="button" to="/picks">
            My picks
          </Link>
        </div>
      )}
      {day && day.games.length > 0 && (
        <ul className="game-grid" aria-label="Games">
          {day.games.map((game, index) => (
            <li key={game.id}>
              <GameBox game={game} now={now} isFirst={index < 6} />
            </li>
          ))}
        </ul>
      )}
      <DayNotes showsTimes={day !== undefined && day.games.length > 0} />
    </>
  );
}

/** Whether "no games" is all there is to say. An older backend doesn't tell. */
function hasSchedule(day: GameDay): boolean {
  const { has_schedule }: Partial<GameDay> = day;
  return has_schedule ?? true;
}
