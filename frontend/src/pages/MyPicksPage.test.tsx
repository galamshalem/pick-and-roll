import { screen, within } from '@testing-library/react';
import type { PicksPage } from '../api/types';
import { location, openApp, startServer, type TestServer } from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
});
afterEach(() => vi.useRealTimers());

/** The picks, without the parts of their sums. */
const rows = async () => {
  const list = await screen.findByRole('list', { name: 'Your picks, newest first' });
  return [...list.children] as HTMLElement[];
};
const result = (row?: HTMLElement) =>
  [...row!.querySelectorAll('.pick-result p, .pick-result li')].map((part) => part.textContent);

it('lists picks newest first, with results and points', async () => {
  server.logIn();
  openApp('/picks');
  const [
    waiting,
    ahead,
    live,
    tonightWrong,
    tonightRight,
    cancelled,
    postponed,
    noForecast,
    wrong,
    heat,
    upset,
  ] = await rows();
  expect(waiting).toHaveTextContent('Sixth Man picks on game day');
  const teams = (row?: HTMLElement) =>
    [...row!.querySelectorAll('.pick-team')].map((team) => team.textContent);
  expect(teams(ahead)).toEqual(['HOUHouston RocketsYour pickSixth Man', 'MEMMemphis Grizzlies']);
  // The home team is the bot's.
  expect(teams(live)).toEqual([
    expect.stringMatching(/^NYNew York Knicks\d+Your pick$/),
    expect.stringMatching(/^BOSBoston Celtics\d+Sixth Man$/),
  ]);
  expect(ahead).not.toHaveTextContent(/You picked|Sixth Man picked/);
  expect(live).toHaveTextContent('Waiting for game result');
  expect(tonightWrong).toHaveTextContent('Wrong');
  expect(tonightRight).toHaveTextContent('Correct');
  expect(cancelled).toHaveTextContent('Void');
  expect(postponed).toHaveTextContent('Postponed');
  expect(noForecast).toHaveTextContent('No Sixth Man forecast');
  expect(wrong).toHaveTextContent('Wrong');
  expect(heat).toHaveTextContent('Heat Check');
  expect(
    within(upset!).getByRole('link', { name: /Dallas Mavericks at Minnesota/ }),
  ).toHaveAttribute('href', '/games/y-upset');
});

it('does not promise a pick of the Sixth Man for a game that is closed for good', async () => {
  server.logIn();
  const body = server.send({ method: 'GET', url: '/me/picks' }).body as PicksPage;
  const games = body.games
    .filter(({ id }) => id === 'y-postponed' || id === 't-picked')
    .flatMap((game) => [
      { ...game, bot: null },
      { ...game, id: `${game.id}-closed`, bot: null, revealed: true, picks_open: false },
    ]);
  server.intercept = (name) =>
    name.startsWith('GET /me/picks') ? { status: 200, body: { ...body, games } } : undefined;
  openApp('/picks');
  expect(
    (await rows()).map((row) => row.querySelector('.pick-detail')!.lastChild!.textContent),
  ).toEqual([
    'Sixth Man picks on game day',
    'No Sixth Man forecast',
    'Sixth Man picks on the new game day',
    'No Sixth Man forecast',
  ]);
});

it('shows the sum of every finished pick, and what it came to', async () => {
  server.logIn();
  openApp('/picks');
  const all = await rows();
  const { games } = server.send({ method: 'GET', url: '/me/picks' }).body as PicksPage;
  const after = (id: string) => games.find((game) => game.id === id)!.pick!.points_after!;
  const row = (id: string) => all[games.findIndex((game) => game.id === id)];

  expect(result(row('y-heat'))).toEqual([
    'Correct',
    'Correct pick +10',
    'Heat Check +2 · 3 in a row',
    '+12 points',
    `Total ${after('y-heat')}`,
  ]);
  expect(result(row('y-upset'))).toEqual([
    'Correct',
    'Correct pick +10',
    'Upset bonus +5',
    '+15 points',
    `Total ${after('y-upset')}`,
  ]);
  // Nothing was added, so the total is that of the pick before.
  expect(after('y-wrong')).toBe(after('y-heat'));
  expect(result(row('y-wrong'))).toEqual(['Wrong', '0 points', `Total ${after('y-heat')}`]);
  expect(result(row('y-cancelled'))).toEqual(["VoidDoesn't count"]);
  expect(result(row('t-live-picked'))).toEqual(['Waiting for game result']);
});

it('adds up in the mock, down to the first pick', async () => {
  server.logIn();
  const { games, points, sources } = server.send({ method: 'GET', url: '/me/picks?limit=100' })
    .body as PicksPage;
  let total = 0;
  for (const { pick } of games.toReversed()) {
    if (pick!.points === null) continue;
    total += pick!.points.total;
    expect(pick!.points_after).toBe(total);
  }
  expect(total).toBe(points);
  expect(Object.values(sources).reduce((sum, source) => sum + source.points, 0)).toBe(points);
});

it('leaves out what an older backend does not send', async () => {
  server.logIn();
  const body = server.send({ method: 'GET', url: '/me/picks' }).body as PicksPage;
  const old = JSON.parse(
    JSON.stringify(body, (key, value: unknown) =>
      ['sources', 'streak', 'points_after'].includes(key) ? undefined : value,
    ),
  ) as unknown;
  server.intercept = (name) =>
    name.startsWith('GET /me/picks') ? { status: 200, body: old } : undefined;
  openApp('/picks');
  const heat = (await rows())[body.games.findIndex(({ id }) => id === 'y-heat')];
  expect(result(heat)).toEqual(['Correct', 'Correct pick +10', 'Heat Check +2', '+12 points']);
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
});

it('pages through older picks in the URL', async () => {
  server.logIn();
  const { user } = openApp('/picks');
  expect(await rows()).toHaveLength(20);
  expect(screen.getByText('1 to 20 of 50')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Newer picks' })).not.toBeInTheDocument();

  await user.click(screen.getByRole('link', { name: 'Older picks' }));
  expect(await screen.findByText('21 to 40 of 50')).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Older picks' }));
  expect(await screen.findByText('41 to 50 of 50')).toBeInTheDocument();
  expect(location()).toBe('/picks?page=3');
  expect(screen.queryByRole('link', { name: 'Older picks' })).not.toBeInTheDocument();
  expect(server.requests).toContain('GET /me/picks?limit=20&offset=40');
});

it('handles a page past the end and a nonsense page', async () => {
  server.logIn();
  const { unmount } = openApp('/picks?page=99');
  expect(await screen.findByText('There are no picks on this page')).toBeInTheDocument();
  unmount();
  openApp('/picks?page=-3');
  expect(await screen.findByText('1 to 20 of 50')).toBeInTheDocument();
});

it('invites a new player to pick', async () => {
  server.signUp();
  openApp('/picks');
  expect(await screen.findByRole('heading', { name: 'No picks yet' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: "Pick tonight's games" })).toHaveAttribute('href', '/');
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
});

it('can retry after a failure', async () => {
  server.logIn();
  server.intercept = (name) => (name.startsWith('GET /me/picks') ? 'offline' : undefined);
  const { user } = openApp('/picks');
  expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the server");
  server.intercept = null;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await rows()).toHaveLength(20);
});

it('shows the points of all picks, also on and between the other pages', async () => {
  server.logIn();
  const body = (url: string) => server.send({ method: 'GET', url }).body as PicksPage;
  const all = body('/me/picks?limit=100').games;
  const points = all.reduce((sum, { pick }) => sum + (pick?.points?.total ?? 0), 0);
  expect(points).toBeGreaterThan(100);

  const { user } = openApp('/picks');
  expect(await screen.findByText(`${points} points`)).toBeInTheDocument();
  expect(screen.getByText('from 50 locked picks')).toBeInTheDocument();
  expect(screen.getByRole('heading', { level: 1, name: 'My picks' })).toBeInTheDocument();

  server.intercept = (name) =>
    name.startsWith('GET /me/picks') ? new Promise(() => {}) : undefined;
  await user.click(screen.getByRole('link', { name: 'Older picks' }));
  expect(await screen.findByText('Loading your picks…')).toBeInTheDocument();
  expect(screen.getByText(`${points} points`)).toBeInTheDocument();
});

it.each([
  [0, 0, '0 points', 'from 0 locked picks'],
  [1, 1, '1 point', 'from 1 locked pick'],
  [1234, 120, '1,234 points', 'from 120 locked picks'],
])('writes %i points from %i picks', async (points, total, first, second) => {
  server.logIn();
  server.intercept = (name) =>
    name.startsWith('GET /me/picks')
      ? { status: 200, body: { points, total, games: [] } }
      : undefined;
  openApp('/picks');
  expect(await screen.findByText(first)).toBeInTheDocument();
  expect(screen.getByText(second)).toBeInTheDocument();
});
