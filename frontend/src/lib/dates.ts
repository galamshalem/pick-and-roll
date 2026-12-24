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

const GAME_DATE_FORMATS = { long: dayFormat, short: dayWithYearFormat, date: dateFormat };

export function formatGameDate(
  date: string,
  style: keyof typeof GAME_DATE_FORMATS = 'long',
): string {
  return GAME_DATE_FORMATS[style].format(Date.parse(`${date}T00:00:00Z`));
}

/** A moment in the user's time zone. English words, but the user's own 12 or 24 hour clock. */
export function formatDateTime(iso: string, { weekday = true } = {}): string {
  const { hourCycle } = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions();
  return new Intl.DateTimeFormat('en-US', {
    weekday: weekday ? 'short' : undefined,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hourCycle,
  }).format(new Date(iso));
}

export function userTimeZone(): string {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ');
}
