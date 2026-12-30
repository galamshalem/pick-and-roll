import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Calendar } from './Calendar';

interface Props {
  /** The day on the page. Null until the server has said which one that is. */
  shown: string | null;
  today: string | null;
  /** Null where there is no such day. */
  previous: string | null;
  next: string | null;
  /** The place between the arrows. It is a link on every other day. */
  home: { label: string; path: string; isHere: boolean };
  pathOf: (date: string) => string;
}

type Pressed = 'previous' | 'home' | 'next' | null;

/** One day back, the page's own day, one day on, and the calendar. All are always there, so nothing jumps. */
export function DayLinks({ shown, today, previous, next, home, pathOf }: Props) {
  const navigate = useNavigate();
  const [isOpen, setIsOpen] = useState(false);
  const calendarRef = useRef<HTMLButtonElement>(null);
  const hereRef = useRef<HTMLSpanElement>(null);
  const homeRef = useRef<HTMLAnchorElement>(null);
  const pressed = useRef<Pressed>(null);
  const { isHere } = home;

  // The link I pressed is no link any more: the middle takes over the keyboard's place.
  useEffect(() => {
    const isGone =
      (pressed.current === 'home' && isHere) ||
      (pressed.current === 'previous' && previous === null) ||
      (pressed.current === 'next' && next === null);
    if (!isGone) return;
    pressed.current = null;
    // Somebody who went on to something else meanwhile stays there.
    if (document.activeElement === document.body) (hereRef.current ?? homeRef.current)?.focus();
  }, [isHere, previous, next]);

  return (
    <nav className="day-nav" aria-label="Game day">
      <Step to={previous && pathOf(previous)} onPress={() => (pressed.current = 'previous')}>
        <Arrow path="M17 10H4M10 3.5L3.5 10l6.5 6.5" />
        <span className="day-words">Previous day</span>
      </Step>
      {isHere ? (
        <span
          ref={hereRef}
          className="day-here"
          role="link"
          aria-current="page"
          aria-disabled="true"
          tabIndex={-1}
        >
          {home.label}
        </span>
      ) : (
        <Link ref={homeRef} to={home.path} onClick={() => (pressed.current = 'home')}>
          {home.label}
        </Link>
      )}
      <Step to={next && pathOf(next)} onPress={() => (pressed.current = 'next')}>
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

interface StepProps {
  to: string | null;
  onPress: () => void;
  children: ReactNode;
}

/** Without a day to go to it only keeps the place: before the first answer, and where the days end. */
function Step({ to, onPress, children }: StepProps) {
  if (to !== null) {
    return (
      <Link to={to} onClick={onPress}>
        {children}
      </Link>
    );
  }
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
