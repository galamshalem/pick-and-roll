import { fireEvent, render, screen, within } from '@testing-library/react';
import { Calendar } from './Calendar';

const onChoose = vi.fn();
const onClose = vi.fn();
beforeEach(() => {
  onChoose.mockReset();
  onClose.mockReset();
});

function open(shown: string, today: string | null = '2026-12-24') {
  render(<Calendar shown={shown} today={today} onChoose={onChoose} onClose={onClose} />);
}
const focused = () => document.activeElement?.getAttribute('aria-label');
const press = (key: string, shiftKey = false) =>
  fireEvent.keyDown(document.activeElement!, { key, shiftKey });
const month = () => screen.getByRole('status').textContent;
const go = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('opens on the day of the page, and marks it and today', () => {
  open('2026-12-25');
  expect(screen.getByRole('dialog', { name: 'Choose a date' })).toBeInTheDocument();
  expect(screen.getByRole('grid', { name: 'December 2026' })).toBeInTheDocument();
  expect(focused()).toBe('Friday, December 25, 2026, shown now');
  expect(screen.getByRole('button', { name: 'Thursday, December 24, 2026, today' })).toBeVisible();
  expect(screen.getAllByRole('gridcell', { selected: true })).toHaveLength(1);
  expect(document.querySelectorAll('.day[tabindex="0"]')).toHaveLength(1);
});

it('puts every date under its weekday, with weeks from Sunday', () => {
  open('2026-12-25');
  const [head, first] = screen.getAllByRole('row');
  expect(within(head!).getAllByRole('columnheader')[0]).toHaveTextContent('Sunday');
  // December 1, 2026 is a Tuesday.
  const cells = within(first!).getAllByRole('gridcell');
  expect(cells.map((cell) => cell.textContent)).toEqual(['', '', '1', '2', '3', '4', '5']);
});

it.each([
  ['ArrowLeft', false, 'Wednesday, December 30, 2026'],
  ['ArrowRight', false, 'Friday, January 1, 2027'],
  ['ArrowUp', false, 'Thursday, December 24, 2026, today'],
  ['ArrowDown', false, 'Thursday, January 7, 2027'],
  ['Home', false, 'Sunday, December 27, 2026'],
  ['End', false, 'Saturday, January 2, 2027'],
  ['PageUp', false, 'Monday, November 30, 2026'],
  ['PageDown', false, 'Sunday, January 31, 2027'],
  ['PageUp', true, 'Wednesday, December 31, 2025'],
  ['PageDown', true, 'Friday, December 31, 2027'],
])('moves the focus with %s (shift: %s)', (key, shift, day) => {
  open('2026-12-31');
  press(key, shift);
  expect(focused()).toBe(day);
});

it('goes to other months and years without taking the focus, and chooses once', () => {
  open('2026-12-31');
  const next = screen.getByRole('button', { name: 'Next month' });
  next.focus();
  go('Next month');
  expect(month()).toBe('January 2027');
  expect(next).toHaveFocus();
  fireEvent.change(screen.getByRole('combobox', { name: 'Month' }), { target: { value: '1' } });
  expect(month()).toBe('February 2027');
  fireEvent.change(screen.getByRole('combobox', { name: 'Year' }), { target: { value: '2024' } });
  expect(month()).toBe('February 2024');
  go('Thursday, February 29, 2024');
  expect(onChoose.mock.calls).toEqual([['2024-02-29']]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('closes without a date', () => {
  open('2026-12-31');
  go('Close');
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onChoose).not.toHaveBeenCalled();
});

it.each([
  ['0001-01-01', 'Previous month', ['ArrowLeft', 'ArrowUp', 'PageUp', 'Home'], 'January 1'],
  ['9999-12-31', 'Next month', ['ArrowRight', 'ArrowDown', 'PageDown', 'End'], 'December 9999'],
])('stops at the end of the calendar: %s', (date, button, keys, name) => {
  open(date);
  const before = focused();
  for (const key of keys) press(key);
  expect(focused()).toBe(before);
  expect(screen.getByRole('button', { name: button })).toHaveAttribute('aria-disabled', 'true');
  go(button);
  expect(month()).toBe(name);
  // Today's years are there too, so the way home is short.
  expect(within(screen.getByRole('combobox', { name: 'Year' })).getByText('2026')).toBeVisible();
});

it('works before today is known', () => {
  open('2026-12-25', null);
  expect(screen.queryByRole('button', { name: /today/ })).not.toBeInTheDocument();
});
