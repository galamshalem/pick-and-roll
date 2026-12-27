// A game day is a US Eastern calendar date written YYYY-MM-DD. It is only ever text from the
// server or the URL: the browser's own date never decides what "today" is.

const DAY_MS = 24 * 60 * 60 * 1000;

export function isGameDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  // Date.parse may roll 2026-02-30 over to March.
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

export function shiftGameDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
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

const GAME_DATE_FORMATS = {
  long: dayFormat,
  short: dayWithYearFormat,
  date: dateFormat,
  button: buttonFormat,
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
