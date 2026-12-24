import { useEffect, useRef } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { describeError } from '../api/errors';
import { ErrorNotice } from '../components/ErrorNotice';
import { DayNotes } from '../components/DayNotes';
import { GameBox } from '../components/GameBox';
import { useLayout } from '../components/useLayout';
import { Loading } from '../components/Loading';
import { formatGameDate, isGameDate, shiftGameDate } from '../lib/dates';
import { useGameDay } from '../lib/useGameDay';
import { useNow } from '../lib/useNow';
import { dayPath } from '../lib/wayBack';

export function TonightPage() {
  const [params] = useSearchParams();
  const date = params.get('date');

  if (date !== null && !isGameDate(date)) {
    return (
      <div className="notice">
        <title>Unknown day | Pick & Roll</title>
        <h1>That day doesn't exist</h1>
        <p>The date in the address should look like 2026-12-25.</p>
        <Link className="button" to="/">
          Go to tonight
        </Link>
      </div>
    );
  }
  return <GameDayView date={date} />;
}

function GameDayView({ date }: { date: string | null }) {
  const { day, error, refresh } = useGameDay(date);
  const { today, setToday } = useLayout();
  const now = useNow(10_000);

  const serverToday = date === null ? day?.date : undefined;
  useEffect(() => {
    if (serverToday) setToday(serverToday);
  }, [serverToday, setToday]);

  // Coming back from a game: return to the box the user left, once.
  const { hash, key } = useLocation();
  const handledKey = useRef<string | null>(null);
  useEffect(() => {
    if (!day || !hash || handledKey.current === key) return;
    handledKey.current = key;
    const box = document.getElementById(hash.slice(1));
    box?.focus({ preventScroll: true });
    box?.scrollIntoView({ block: 'center' });
  }, [day, hash, key]);

  const shown = date ?? day?.date ?? null;
  const title = date === null ? 'Tonight' : formatGameDate(date);
  const linkTo = (target: string) => dayPath(target, today);

  return (
    <>
      <title>{`${title} | Pick & Roll`}</title>
      <div className="hero">
        <h1>{title}</h1>
        <p className="hero-date">
          {date === null
            ? day && formatGameDate(day.date)
            : date === today && 'This is the current game day.'}
        </p>
        <nav className="day-nav" aria-label="Game day">
          {shown && <Link to={linkTo(shiftGameDate(shown, -1))}>Previous day</Link>}
          {date !== null && <Link to="/">Back to tonight</Link>}
          {shown && <Link to={linkTo(shiftGameDate(shown, 1))}>Next day</Link>}
        </nav>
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

      {day?.games.length === 0 && (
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
