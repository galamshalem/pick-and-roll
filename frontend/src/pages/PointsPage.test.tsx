import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Game, PicksPage } from '../api/types';
import {
  backLinks,
  goBack,
  location,
  openApp,
  startServer,
  type TestServer,
} from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
});
afterEach(() => vi.useRealTimers());

const rows = async () => {
  const list = await screen.findByRole('list', {
    name: 'Games that gave you points, newest first',
  });
  return [...list.children] as HTMLElement[];
};
const parts = (row?: HTMLElement) =>
  [...row!.querySelectorAll('.earned-parts li')].map((part) => part.textContent);
const picks = (query = '') =>
  server.send({ method: 'GET', url: `/me/picks${query}` }).body as PicksPage;
const rowOf = async (id: string) =>
  (await rows())[picks('?earned=true').games.findIndex((game) => game.id === id)];
/** The first page with other games on it. */
const answerWith = (change: (page: PicksPage) => PicksPage) => {
  const body = change(picks('?earned=true'));
  server.intercept = (name) =>
    name.startsWith('GET /me/picks') ? { status: 200, body } : undefined;
};
const changed = (game: Game, pick: Partial<NonNullable<Game['pick']>>, bot = game.bot): Game => ({
  ...game,
  bot,
  pick: { ...game.pick!, ...pick },
});

it('opens from My picks, which stays marked, with one arrow back', async () => {
  server.logIn();
  const { user } = openApp('/picks');
  await user.click(await screen.findByRole('link', { name: 'See my points' }));
  await screen.findByRole('heading', { level: 1, name: 'My points' });
  expect(location()).toBe('/points');
  expect(screen.getByRole('link', { name: 'My picks' })).toHaveAttribute('aria-current', 'true');
  expect(backLinks()).toEqual(['Back to My picks']);
  expect(await screen.findByText('289 points')).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Back to My picks' }));
  expect(location()).toBe('/picks');
});

it('lists only the games that gave points, newest first, on pages of 20', async () => {
  server.logIn();
  const { user } = openApp('/points');
  const all = picks('?limit=100').games.filter((game) => (game.pick!.points?.total ?? 0) > 0);
  expect(all).toHaveLength(26);
  const links = async () =>
    (await rows()).map((row) => within(row).getByRole('link').getAttribute('href'));
  expect(await links()).toEqual(all.slice(0, 20).map(({ id }) => `/games/${id}`));
  expect(screen.getByText('1 to 20 of 26')).toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Older picks' }));
  await waitFor(async () =>
    expect(await links()).toEqual(all.slice(20).map(({ id }) => `/games/${id}`)),
  );
  expect(location()).toBe('/points?page=2');
});

it('has a line for every bonus, and none without one', async () => {
  server.logIn();
  openApp('/points');
  const heat = await rowOf('y-heat');
  expect(heat).toHaveTextContent('+12 points');
  expect(parts(heat)).toEqual([
    'Correct pick +10',
    'Bonus: 3 correct picks in a row (Heat Check) +2',
  ]);
  const upset = await rowOf('y-upset');
  expect(upset).toHaveTextContent('+15 points');
  expect(parts(upset)).toEqual([
    'Correct pick +10',
    expect.stringMatching(/^Bonus: the Sixth Man gave .+ only \d+(\.\d+)?% \(upset\) \+5$/),
  ]);
  const plain = await rowOf('y-correct');
  expect(plain).toHaveTextContent('+10 points');
  expect(parts(plain)).toEqual([]);
  // Only my own team is marked.
  expect(within(plain!).getAllByText('Your pick')).toHaveLength(1);
  expect(within(plain!).queryByText('Sixth Man')).not.toBeInTheDocument();
});

it('says my total after every game, and what it is made of', async () => {
  server.logIn();
  answerWith((page) => ({
    ...page,
    points: 1088,
    sources: {
      correct_picks: { count: 8, points: 1080 },
      upsets: { count: 0, points: 0 },
      heat_checks: { count: 4, points: 8 },
    },
  }));
  openApp('/points');
  const after = picks('?earned=true').games.map(({ pick }) => pick!.points_after);
  expect((await rows()).map((row) => row.querySelector('.earned-after')!.textContent)).toEqual(
    after.map((total) => `Total after this game ${total}`),
  );
  const summary = within(screen.getByRole('region', { name: 'Points summary' }));
  // Not worked out here: 8 × 10 is not 1,080.
  expect(
    summary.getAllByRole('row').map((row) => [...row.children].map((cell) => cell.textContent)),
  ).toEqual([
    ['For', 'Times', 'Points'],
    ['Correct picks', '8 × 10', '1,080'],
    ['Upset bonuses', '0 × 5', '0'],
    ['Heat Checks', '4 × 2', '8'],
    ['Total', '1,088'],
  ]);
});

it('shows two bonuses on one game, and a chance just under 40% as it is', async () => {
  server.logIn();
  answerWith((page) => {
    const game = page.games.find(({ id }) => id === 'y-upset')!;
    const chance = game.pick!.side === 'home' ? 0.396 : 0.604;
    const points = { base: 10, upset: 5, heat_check: 2, total: 17 } as const;
    return {
      ...page,
      games: [changed(game, { points, streak: 5 }, { ...game.bot!, home_win_probability: chance })],
    };
  });
  openApp('/points');
  const [row] = await rows();
  expect(row).toHaveTextContent('+17 points');
  expect(parts(row)).toEqual([
    'Correct pick +10',
    expect.stringMatching(/ only 39\.6% \(upset\) \+5$/),
    'Bonus: 5 correct picks in a row (Heat Check) +2',
  ]);
});

it('leaves out picks without points that an older backend sends', async () => {
  server.logIn();
  const body = picks();
  const earned = body.games.filter((game) => (game.pick!.points?.total ?? 0) > 0);
  expect(earned.length).toBeLessThan(body.games.length);
  server.intercept = (name) =>
    name.startsWith('GET /me/picks') ? { status: 200, body } : undefined;
  openApp('/points');
  expect(await rows()).toHaveLength(earned.length);
});

it('comes back from a game to its place, also after a visit to a team', async () => {
  server.logIn();
  const { user } = openApp('/points?page=2');
  const [, second] = await rows();
  const link = within(second!).getByRole('link');
  const { id } = link;
  await user.click(link);
  await screen.findByRole('article');
  expect(backLinks()).toEqual(['Back to My points']);

  const [players] = screen.getAllByRole('link', { name: /^Players & injuries/ });
  await user.click(players!);
  await user.click(await screen.findByRole('link', { name: /^Back to [A-Z]+ (at|vs) [A-Z]+$/ }));
  await screen.findByRole('article');
  expect(backLinks()).toEqual(['Back to My points']);

  await user.click(screen.getByRole('link', { name: 'Back to My points' }));
  await rows();
  expect(location()).toBe('/points?page=2');
  await waitFor(() => expect(document.getElementById(id)).toHaveFocus());
});

it("finds the place with the browser's Back button too", async () => {
  server.logIn();
  const { user } = openApp('/points');
  const link = within((await rows())[3]!).getByRole('link');
  const { id } = link;
  await user.click(link);
  await screen.findByRole('article');
  goBack();
  await rows();
  await waitFor(() => expect(document.getElementById(id)).toHaveFocus());
});

it('is friendly when nothing was earned yet', async () => {
  server.signUp();
  openApp('/points');
  expect(await screen.findByRole('heading', { name: 'No points yet' })).toBeInTheDocument();
  expect(screen.getByText('0 points')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Points summary' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: "Pick tonight's games" })).toHaveAttribute('href', '/');
  expect(screen.queryByRole('list', { name: /^Games that gave/ })).not.toBeInTheDocument();
});

it('leads back from a page that does not exist', async () => {
  server.logIn();
  openApp('/points?page=9');
  expect(await screen.findByRole('link', { name: 'Go to your newest points' })).toHaveAttribute(
    'href',
    '/points',
  );
});

it('offers another try, and keeps the list when a refresh fails', async () => {
  server.logIn();
  const fail = (name: string) =>
    name.startsWith('GET /me/picks') ? { status: 500, body: { detail: 'x' } } : undefined;
  server.intercept = fail;
  const { user } = openApp('/points');
  const retry = await screen.findByRole('button', { name: 'Try again' });
  server.intercept = null;
  await user.click(retry);
  const before = await rows();

  server.intercept = fail;
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByText(/This page may be out of date/)).toBeInTheDocument();
  expect(await rows()).toHaveLength(before.length);
  server.intercept = null;
  await user.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() =>
    expect(screen.queryByText(/This page may be out of date/)).not.toBeInTheDocument(),
  );
});
