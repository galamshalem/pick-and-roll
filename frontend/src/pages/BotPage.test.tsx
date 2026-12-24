import { screen, within } from '@testing-library/react';
import { findCard, location, openApp, startServer, type TestServer } from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
  server.logIn();
});
afterEach(() => vi.useRealTimers());

const useCase = (name: string) => server.send({ method: 'GET', url: `/mock/bot/${name}` });
const bars = () =>
  within(screen.getByRole('list', { name: 'Correct picks' }))
    .getAllByRole('listitem')
    .map((item) => item.textContent);

it('shows the result, the season, the baselines and the Brier score', async () => {
  openApp('/bot');
  expect(
    await screen.findByRole('heading', { name: 'The Sixth Man was ahead of both simple rules' }),
  ).toBeInTheDocument();
  expect(screen.getByText(/700 of 1,000 games in the 2025-26 season/)).toBeInTheDocument();
  expect(bars()).toEqual([
    'The Sixth Man70.0%',
    'Always the home team55.0%',
    'Always the better record65.0%',
  ]);
  expect(screen.getByText(/chosen on 2023-24 and 2024-25/)).toBeInTheDocument();
  expect(screen.getByText(/Lower is better/)).toBeInTheDocument();
  expect(screen.getByText('0.200')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'How it picks' })).toBeInTheDocument();
});

it('draws bars from zero, as long as the share they stand for', async () => {
  useCase('close');
  const { container } = openApp('/bot');
  await screen.findByRole('list', { name: 'Correct picks' });
  const widths = [...container.querySelectorAll<HTMLElement>('.bar span')].map((bar) =>
    parseFloat(bar.style.width),
  );
  expect(widths[0]).toBeCloseTo(64.63, 1);
  expect(widths[1]).toBeCloseTo(55.04, 1);
  expect(bars()[2]).toBe('Always the better record64.55%');
});

it('says plainly that the bot lost', async () => {
  useCase('behind');
  openApp('/bot');
  expect(
    await screen.findByRole('heading', { name: 'The Sixth Man was behind both simple rules' }),
  ).toBeInTheDocument();
  expect(screen.getByText(/150 fewer correct picks/)).toBeInTheDocument();
  expect(screen.getByText(/Saying 50% every time would have scored better/)).toBeInTheDocument();
});

it('says when the bot was not measured, and still explains how it picks', async () => {
  useCase('none');
  openApp('/bot');
  expect(await screen.findByRole('heading', { name: 'Not measured yet' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByText(/doesn't know about injuries/)).toBeInTheDocument();
  expect(screen.getByText(/also played the day before/)).toBeInTheDocument();
});

it('treats a report without games as not measured', async () => {
  const body = server.send({ method: 'GET', url: '/bot/report' }).body as object;
  server.intercept = (name) =>
    name === 'GET /bot/report' ? { status: 200, body: { ...body, games: 0 } } : undefined;
  openApp('/bot');
  expect(await screen.findByRole('heading', { name: 'Not measured yet' })).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent('NaN');
});

it('can retry a failure', async () => {
  server.intercept = (name) => (name === 'GET /bot/report' ? 'html' : undefined);
  const { user } = openApp('/bot');
  await screen.findByRole('alert');
  server.intercept = null;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('list', { name: 'Correct picks' })).toBeInTheDocument();
});

it('opens from a game card and comes back with an unlocked choice', async () => {
  const { user } = openApp('/');
  const open = await findCard('Los Angeles Lakers at Golden State Warriors');
  await user.click(open.getByRole('radio', { name: /Lakers/ }));
  const live = await findCard('Chicago Bulls at Milwaukee Bucks');
  await user.click(live.getByRole('link', { name: 'How good is the Sixth Man?' }));
  await screen.findByRole('heading', { name: 'The Sixth Man' });
  expect(location()).toBe('/bot');

  await user.click(screen.getByRole('link', { name: 'Back to CHI at MIL' }));
  const again = await findCard('Los Angeles Lakers at Golden State Warriors');
  expect(again.getByRole('radio', { name: /Lakers/ })).toBeChecked();
});

it('opens from a team page, and keeps the way back to both the team and the game', async () => {
  const { user } = openApp('/');
  const card = await findCard('Los Angeles Lakers at Golden State Warriors');
  await user.click(card.getByRole('link', { name: 'Golden State Warriors' }));
  await user.click(await screen.findByRole('checkbox', { name: 'Only out or questionable' }));
  await user.click(screen.getByRole('link', { name: 'Sixth Man' }));
  await user.click(await screen.findByRole('link', { name: 'Back to Golden State Warriors' }));
  expect(location()).toBe('/teams/9?show=injured');
  expect(await screen.findAllByRole('link', { name: 'Back to LAL at GS' })).toHaveLength(2);
});
