import type { Game } from '../api/types';
import { startServer } from '../test/harness';
import { gameLine } from './gameLine';

afterEach(() => vi.useRealTimers());

function line(id: string, changes: Partial<Game> = {}) {
  const server = startServer();
  server.logIn();
  const { state, mine } = gameLine({ ...server.game(id), ...changes }, Date.now());
  return [state, mine?.text ?? null];
}

it('keeps showing a pick on a game that moved or was called off', () => {
  expect(line('y-postponed')).toEqual(['Postponed', 'Picked MIL']);
  expect(line('y-cancelled')).toEqual(['Cancelled', 'Pick void']);
});

it('does not call a pick wrong before the server has scored it', () => {
  const pick = { side: 'home', locked_at: '2026-12-24T00:00:00Z', result: 'pending' } as const;
  expect(
    line('t-final', { pick: { ...pick, points: null, streak: null, points_after: null } }),
  ).toEqual(['Final 105-97', 'Picked PHI']);
});

it('leaves out a score that is missing', () => {
  expect(line('t-live', { home_score: null, away_score: null })).toEqual(['Live', 'No pick']);
});

it('says that a game is open or closed as the server does, not as this clock does', () => {
  expect(line('t-scheduled', { picks_open: false })).toEqual(['Due to start', 'No pick']);
  expect(line('t-due', { picks_open: true })[1]).toBe('Not picked');
  // An older server doesn't say.
  expect(line('t-due', { picks_open: undefined })).toEqual(['Due to start', 'No pick']);
  expect(line('t-scheduled', { picks_open: undefined })[1]).toBe('Not picked');
});
