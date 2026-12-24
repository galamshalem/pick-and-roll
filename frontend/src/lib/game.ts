import type { Side } from '../api/types';

export function sidesOf<T>(value: { home: T; away: T }): [Side, T][] {
  // The away team comes first, as in "Knicks at Celtics".
  return [
    ['away', value.away],
    ['home', value.home],
  ];
}

export function formatPoints(total: number): string {
  return total > 0 ? `+${total} points` : '0 points';
}
