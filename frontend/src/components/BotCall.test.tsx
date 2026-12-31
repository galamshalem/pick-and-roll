import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import type { BotForecast } from '../api/types';
import { startServer } from '../test/harness';
import { BotCall } from './BotCall';

afterEach(() => vi.useRealTimers());

function show(bot: Partial<BotForecast>) {
  const server = startServer();
  server.logIn();
  const game = server.game('t-live-picked'); // Picked: the away team, New York.
  return render(
    <MemoryRouter>
      <BotCall game={{ ...game, bot: { ...game.bot!, ...bot } }} />
    </MemoryRouter>,
  );
}

it('shows every reason in the order the server gave', () => {
  const reasons = [
    'The New York Knicks have the higher rating, but they also played yesterday and that costs them more tonight.',
    'The Boston Celtics play at home, and home teams win more often than not, which is worth about four points.',
    'The New York Knicks have won more of their games so far, against teams that were stronger on average.',
  ];
  show({ side: 'home', home_win_probability: 0.51, reasons });
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(reasons);
  expect(screen.getByRole('region')).toHaveTextContent('picks Boston Celtics51%');
  expect(screen.getByText('You are going against the Sixth Man.')).toBeInTheDocument();
});

it.each(['higher Sixth Man rating', 'higher rating'])('explains a "%s"', (words) => {
  show({ reasons: [`Boston Celtics have a ${words}.`] });
  const note = screen.getByText(
    'The Sixth Man rating is its own score for each team, not the win-loss record. Bigger wins and stronger opponents count for more.',
  );
  expect(screen.getByRole('list', { name: 'Reasons' }).nextElementSibling).toBe(note);
});

it('follows the side the server gave, also in an even game', () => {
  show({ side: 'away', home_win_probability: 0.5, reasons: [] });
  expect(screen.getByRole('region')).toHaveTextContent('picks New York Knicks50%');
  expect(screen.getByText('You and the Sixth Man agree.')).toBeInTheDocument();
  expect(screen.queryByRole('list')).not.toBeInTheDocument();
  expect(screen.queryByText(/The Sixth Man rating is/)).not.toBeInTheDocument();
});

it('leaves room for the smallest chance in the bar', () => {
  const { container } = show({ side: 'home', home_win_probability: 0.97 });
  const [away, home] = container.querySelectorAll<HTMLElement>('.chance-bar span');
  expect(parseFloat(away!.style.width)).toBeCloseTo(3);
  expect(home).toHaveClass('chance-picked');
});
