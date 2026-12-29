import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  FIRST_YEAR,
  formatGameDate,
  LAST_YEAR,
  MONTHS,
  shiftGameDate,
  shiftMonth,
  weekdayOf,
  weeksOfMonth,
  yearOf,
} from '../lib/dates';
import { Modal } from './Modal';
import { ModalTitle } from './ModalTitle';

interface Props {
  shown: string;
  today: string | null;
  onChoose: (date: string) => void;
  /** It closed, with or without a date. The page returns the focus to the button. */
  onClose: () => void;
}

/** Weeks start on Sunday, as in the US, where the games are. */
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A window with one month at a time. The arrow keys move between days, Page Up and Down between months. */
export function Calendar({ shown, today, onChoose, onClose }: Props) {
  // The day the keyboard is on. Its month is the one on the page.
  const [cursor, setCursor] = useState(shown);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cursorRef = useRef<HTMLButtonElement>(null);
  const movesFocus = useRef(false);
  const id = useId();

  useLayoutEffect(() => {
    if (movesFocus.current) cursorRef.current?.focus();
    movesFocus.current = false;
  }, [cursor]);

  const year = yearOf(cursor);
  const month = Number(cursor.slice(5, 7)) - 1;
  const before = shiftMonth(cursor, -1);
  const after = shiftMonth(cursor, 1);

  function handleKey(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = dateAfterKey(cursor, event.key, event.shiftKey);
    if (target === undefined) return;
    event.preventDefault();
    if (target === null || target === cursor) return;
    movesFocus.current = true;
    setCursor(target);
  }

  function nameOf(date: string): string {
    const notes = [date === today && 'today', date === shown && 'shown now'].filter(Boolean);
    return [formatGameDate(date, 'full'), ...notes].join(', ');
  }

  return (
    <Modal
      dialogRef={dialogRef}
      focusRef={cursorRef}
      isSending={false}
      closesOutside
      className="calendar"
      aria-labelledby={`${id}-title`}
      onClose={onClose}
    >
      <ModalTitle id={`${id}-title`} dialogRef={dialogRef} isSending={false}>
        Choose a date
      </ModalTitle>
      <div className="calendar-month">
        <MonthButton label="Previous month" target={before} onGo={setCursor} />
        <select
          aria-label="Month"
          value={month}
          onChange={({ target }) =>
            setCursor(shiftMonth(cursor, Number(target.value) - month) ?? cursor)
          }
        >
          {MONTHS.map((name, index) => (
            <option key={name} value={index}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label="Year"
          value={year}
          onChange={({ target }) =>
            setCursor(shiftMonth(cursor, (Number(target.value) - year) * 12) ?? cursor)
          }
        >
          {yearsAround(year, today).map((one) => (
            <option key={one}>{one}</option>
          ))}
        </select>
        <MonthButton label="Next month" target={after} onGo={setCursor} />
      </div>
      <p id={`${id}-month`} className="visually-hidden" role="status">
        {MONTHS[month]} {year}
      </p>
      <table role="grid" aria-labelledby={`${id}-month`} onKeyDown={handleKey}>
        <thead>
          <tr>
            {WEEKDAYS.map((name) => (
              <th key={name} scope="col">
                <span aria-hidden="true">{name.slice(0, 2)}</span>
                <span className="visually-hidden">{name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeksOfMonth(cursor).map((week, row) => (
            <tr key={row}>
              {week.map((date, column) => (
                <td key={column} role="gridcell" aria-selected={date ? date === shown : undefined}>
                  {date && (
                    <button
                      ref={date === cursor ? cursorRef : undefined}
                      type="button"
                      className={dayClass(date, shown, today)}
                      aria-label={nameOf(date)}
                      tabIndex={date === cursor ? 0 : -1}
                      onClick={() => {
                        dialogRef.current?.close();
                        onChoose(date);
                      }}
                    >
                      {Number(date.slice(8))}
                    </button>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

interface MonthButtonProps {
  label: 'Previous month' | 'Next month';
  /** Null at the ends of the calendar. */
  target: string | null;
  onGo: (date: string) => void;
}

function MonthButton({ label, target, onGo }: MonthButtonProps) {
  return (
    // Not `disabled`, which would lose the keyboard's place.
    <button
      type="button"
      className="month-button"
      aria-label={label}
      aria-disabled={target === null}
      onClick={() => target && onGo(target)}
    >
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d={label === 'Next month' ? 'M7.5 4l6 6-6 6' : 'M12.5 4l-6 6 6 6'} />
      </svg>
    </button>
  );
}

/** Where a key leads: undefined for a key that means nothing here, null past the ends of the calendar. */
function dateAfterKey(date: string, key: string, shift: boolean): string | null | undefined {
  const weekday = weekdayOf(date);
  switch (key) {
    case 'ArrowLeft':
      return shiftGameDate(date, -1);
    case 'ArrowRight':
      return shiftGameDate(date, 1);
    case 'ArrowUp':
      return shiftGameDate(date, -7);
    case 'ArrowDown':
      return shiftGameDate(date, 7);
    case 'Home':
      return shiftGameDate(date, -weekday);
    case 'End':
      return shiftGameDate(date, 6 - weekday);
    case 'PageUp':
      return shiftMonth(date, shift ? -12 : -1);
    case 'PageDown':
      return shiftMonth(date, shift ? 12 : 1);
    default:
      return undefined;
  }
}

function dayClass(date: string, shown: string, today: string | null): string {
  return ['day', date === shown && 'day-shown', date === today && 'day-today']
    .filter(Boolean)
    .join(' ');
}

/** Ten years to each side of the year on the page, and of today. */
function yearsAround(year: number, today: string | null): number[] {
  const middles = today ? [year, yearOf(today)] : [year];
  const years = middles.flatMap((one) => Array.from({ length: 21 }, (_, n) => one - 10 + n));
  return [...new Set(years)]
    .filter((one) => one >= FIRST_YEAR && one <= LAST_YEAR)
    .sort((a, b) => a - b);
}
