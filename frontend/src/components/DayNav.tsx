import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { shiftGameDate } from '../lib/dates';
import { Calendar } from './Calendar';

interface Props {
  /** The day on the page. Null until the server has said what today is. */
  shown: string | null;
  today: string | null;
  isToday: boolean;
}

/** One day back, today, one day on, and the calendar. All of them are always there, so nothing jumps. */
export function DayNav({ shown, today, isToday }: Props) {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const calendarRef = useRef<HTMLButtonElement>(null);
  const todayRef = useRef<HTMLSpanElement>(null);
  const pressedToday = useRef(false);

  // The link I pressed has become plain text, which takes over the keyboard's place.
  useEffect(() => {
    if (isToday && pressedToday.current) todayRef.current?.focus();
    pressedToday.current = false;
  }, [isToday]);

  const stepTo = (days: number) => {
    const target = shown && shiftGameDate(shown, days);
    return target && pathOf(target);
  };

  return (
    <nav className="day-nav" aria-label="Game day">
      <Step to={stepTo(-1)}>
        <Arrow path="M17 10H4M10 3.5L3.5 10l6.5 6.5" />
        <span className="day-words">Previous day</span>
      </Step>
      {isToday ? (
        <span
          ref={todayRef}
          className="day-here"
          role="link"
          aria-current="page"
          aria-disabled="true"
          tabIndex={-1}
        >
          Today
        </span>
      ) : (
        <Link to="/" onClick={() => (pressedToday.current = true)}>
          Today
        </Link>
      )}
      <Step to={stepTo(1)}>
        <span className="day-words">Next day</span>
        <Arrow path="M3 10h13M10 3.5l6.5 6.5-6.5 6.5" />
      </Step>
      <button
        ref={calendarRef}
        type="button"
        className="day-calendar"
        aria-label="Choose a date"
        aria-haspopup="dialog"
        disabled={shown === null}
        onClick={() => setIsOpen(true)}
      >
        <svg viewBox="0 0 20 20" aria-hidden="true">
          <path d="M3 5h14v12H3zM3 9h14M7 2.5V6M13 2.5V6M7 13h.01M10 13h.01M13 13h.01" />
        </svg>
      </button>
      {isOpen && shown && (
        <Calendar
          shown={shown}
          today={today}
          onChoose={(date) => void navigate(pathOf(date))}
          onClose={() => {
            calendarRef.current?.focus();
            setIsOpen(false);
          }}
        />
      )}
    </nav>
  );
}

/**
 * Always with the date, also for today: the plain address is another day after midnight, and a link must
 * not lead to another day than it said.
 */
const pathOf = (date: string) => `/?date=${date}`;

/** Without a day to go to it only keeps the place: before the first answer, and at the ends of the calendar. */
function Step({ to, children }: { to: string | null; children: ReactNode }) {
  if (to !== null) return <Link to={to}>{children}</Link>;
  return (
    <span className="day-off" aria-hidden="true">
      {children}
    </span>
  );
}

function Arrow({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
