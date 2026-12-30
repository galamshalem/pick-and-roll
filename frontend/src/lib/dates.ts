// A game day is a US Eastern calendar date written YYYY-MM-DD. It is only ever text from the
// server or the URL: the browser's own date never decides what "today" is.

const DAY_MS = 24 * 60 * 60 * 1000;

/** The years that fit into YYYY, as for the server. */
export const FIRST_YEAR = 1;
export const LAST_YEAR = 9999;

export const MONTHS = [
  ...['January', 'February', 'March', 'April', 'May', 'June', 'July'],
  ...['August', 'September', 'October', 'November', 'December'],
];

export function isGameDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || yearOf(value) < FIRST_YEAR) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  // Date.parse may roll 2026-02-30 over to March.
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

const easternFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });

/** Only to notice that the server's today may have changed. It never decides what today is. */
export function easternDate(time: number): string {
  // The Canadian format is YYYY-MM-DD.
  return easternFormat.format(time);
}

export function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/** Null before the first or after the last date there is. */
export function shiftGameDate(date: string, days: number): string | null {
  // Other years are written with a sign and six digits, which is no game date.
  const [shifted] = new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .split('T');
  return isGameDate(shifted!) ? shifted! : null;
}

/** The same day of another month, or that month's last day when it is shorter. */
export function shiftMonth(date: string, months: number): string | null {
  const index = yearOf(date) * 12 + Number(date.slice(5, 7)) - 1 + months;
  const year = Math.floor(index / 12);
  if (year < FIRST_YEAR || year > LAST_YEAR) return null;
  const start = `${String(year).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
  for (let day = Number(date.slice(8)); day > 28; day -= 1) {
    if (isGameDate(`${start}-${day}`)) return `${start}-${day}`;
  }
  return `${start}-${date.slice(8) < '28' ? date.slice(8) : '28'}`;
}

/** 0 is Sunday. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** The month of a date, as six weeks from Sunday to Saturday. Null where another month would be. */
export function weeksOfMonth(date: string): (string | null)[][] {
  const month = date.slice(0, 8);
  const blank = weekdayOf(`${month}01`);
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const day = week * 7 + weekday - blank + 1;
      const one = `${month}${String(day).padStart(2, '0')}`;
      return day > 0 && isGameDate(one) ? one : null;
    }),
  );
}

const dayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'long',
  month: 'long',
  day: 'numeric',
});

const dayWithYearFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

const buttonFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});

const fullFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  weekday: 'long',
  month: 'long',
  day: 'numeric',
  year: 'numeric',
});

const monthDayFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
});

const GAME_DATE_FORMATS = {
  long: dayFormat,
  full: fullFormat,
  short: dayWithYearFormat,
  date: dateFormat,
  button: buttonFormat,
  day: monthDayFormat,
};

export function formatGameDate(
  date: string,
  style: keyof typeof GAME_DATE_FORMATS = 'long',
): string {
  return GAME_DATE_FORMATS[style].format(Date.parse(`${date}T00:00:00Z`));
}

/** English words, but the user's own 12 or 24 hour clock. */
function userHourCycle() {
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
}

/** A moment in the user's time zone. */
export function formatDateTime(iso: string, { weekday = true, year = false } = {}): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: weekday ? 'short' : undefined,
    month: 'short',
    day: 'numeric',
    year: year ? 'numeric' : undefined,
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: userHourCycle(),
  }).format(new Date(iso));
}

/** The day of a moment in the user's time zone. */
export function formatLocalDate(iso: string): string {
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'long' }).format(new Date(iso));
}

/** Tip-off in the user's time zone, with the weekday only when it isn't the game day's own date. */
export function formatTipoff(iso: string, gameDate: string): string {
  const tipoff = new Date(iso);
  const time = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: userHourCycle(),
  }).format(tipoff);
  // The Canadian format is YYYY-MM-DD.
  if (new Intl.DateTimeFormat('en-CA').format(tipoff) === gameDate) return time;
  return `${new Intl.DateTimeFormat('en-US', { weekday: 'short' }).format(tipoff)} ${time}`;
}

export function userTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ');
}
