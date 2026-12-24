import {
  formatGameDate,
  formatDateTime,
  formatLocalDate,
  formatTipoff,
  isGameDate,
  shiftGameDate,
} from './dates';

it('moves between days without depending on the local time zone', () => {
  expect(shiftGameDate('2026-12-31', 1)).toBe('2027-01-01');
  expect(shiftGameDate('2028-03-01', -1)).toBe('2028-02-29');
  // The day US clocks change.
  expect(shiftGameDate('2027-03-14', 1)).toBe('2027-03-15');
  expect(formatGameDate('2026-12-24')).toBe('Thursday, December 24');
});

it('accepts only real dates', () => {
  expect(isGameDate('2026-12-24')).toBe(true);
  for (const bad of ['2026-02-30', '2026-13-01', '24-12-2026', '', 'today']) {
    expect(isGameDate(bad)).toBe(false);
  }
});

it("shows tip-off in the user's time zone, with its own day", () => {
  // 7:30 PM on December 24 in New York.
  expect(formatDateTime('2026-12-25T00:30:00Z')).toMatch(/^Fri, Dec 25, (2:30 AM|02:30)$/);
});

it("names the weekday of a tip-off only when it isn't the game day", () => {
  // The tests run in Jerusalem, seven hours ahead of New York.
  expect(formatTipoff('2026-12-24T18:00:00Z', '2026-12-24')).toMatch(/^(8:00 PM|20:00)$/);
  expect(formatTipoff('2026-12-25T00:30:00Z', '2026-12-24')).toMatch(/^Fri (2:30 AM|02:30)$/);
});

it("shows the day of a moment in the user's time zone", () => {
  expect(formatLocalDate('2026-12-24T21:59:00Z')).toBe('December 24, 2026');
  expect(formatLocalDate('2026-12-24T22:00:00Z')).toBe('December 25, 2026');
});
