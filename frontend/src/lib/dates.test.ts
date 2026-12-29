import {
  formatGameDate,
  formatDateTime,
  formatLocalDate,
  formatTipoff,
  isGameDate,
  shiftGameDate,
  shiftMonth,
  weeksOfMonth,
} from './dates';

it('moves between days without depending on the local time zone', () => {
  expect(shiftGameDate('2026-12-31', 1)).toBe('2027-01-01');
  expect(shiftGameDate('2028-03-01', -1)).toBe('2028-02-29');
  // The day US clocks change.
  expect(shiftGameDate('2027-03-14', 1)).toBe('2027-03-15');
  expect(formatGameDate('2026-12-24')).toBe('Thursday, December 24');
});

it('ends with the first and the last year of four digits', () => {
  expect(shiftGameDate('0001-01-02', -1)).toBe('0001-01-01');
  expect(shiftGameDate('0001-01-01', -1)).toBeNull();
  expect(shiftGameDate('9999-12-30', 1)).toBe('9999-12-31');
  expect(shiftGameDate('9999-12-31', 1)).toBeNull();
  expect(shiftMonth('0001-01-15', -1)).toBeNull();
  expect(shiftMonth('9999-12-15', 1)).toBeNull();
  expect(shiftMonth('0001-02-15', -1)).toBe('0001-01-15');
});

it('moves between months, to the last day of a shorter one', () => {
  expect(shiftMonth('2026-12-31', 1)).toBe('2027-01-31');
  expect(shiftMonth('2026-12-31', 2)).toBe('2027-02-28');
  expect(shiftMonth('2027-12-31', 2)).toBe('2028-02-29');
  expect(shiftMonth('2027-01-05', -1)).toBe('2026-12-05');
  expect(shiftMonth('2026-05-31', -1)).toBe('2026-04-30');
  expect(shiftMonth('2026-12-24', -27)).toBe('2024-09-24');
});

it('lays a month out in six weeks from Sunday', () => {
  // The month in which US clocks change.
  const weeks = weeksOfMonth('2027-03-20');
  expect(weeks).toHaveLength(6);
  expect(weeks[0]).toEqual([
    ...[null, '2027-03-01', '2027-03-02', '2027-03-03'],
    ...['2027-03-04', '2027-03-05', '2027-03-06'],
  ]);
  expect(weeks.flat().filter(Boolean)).toHaveLength(31);
  // It starts on a Saturday, and so needs all six.
  expect(weeksOfMonth('2026-08-01')[5]!.slice(0, 2)).toEqual(['2026-08-30', '2026-08-31']);
});

it('accepts only real dates', () => {
  expect(isGameDate('2026-12-24')).toBe(true);
  expect(isGameDate('0001-01-01')).toBe(true);
  for (const bad of ['0000-12-31', '2026-02-30', '2026-13-01', '24-12-2026', '', 'today']) {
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
