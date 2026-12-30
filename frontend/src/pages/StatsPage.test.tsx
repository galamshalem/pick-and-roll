import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Stats } from '../api/types';
import { comparePercents } from '../lib/stats';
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
  server.logIn();
});
afterEach(() => vi.useRealTimers());

const record = (correct: number, wrong: number, points = correct * 10) => ({
  correct,
  wrong,
  points,
  accuracy: correct + wrong === 0 ? null : correct / (correct + wrong),
});
const STATS: Stats = {
  me: record(18, 11, 1195),
  same_games: { me: record(16, 9, 175), bot: record(14, 11, 150) },
  current_streak: 1,
  best_streak: 6,
  best_team: {
    id: '18',
    abbreviation: 'NY',
    name: 'New York Knicks',
    logo_url: 'https://example.com/ny.png',
    correct: 4,
    wrong: 1,
  },
};
const answerWith = (changes: Partial<Stats>) => {
  server.intercept = (name) =>
    name === 'GET /me/stats' ? { status: 200, body: { ...STATS, ...changes } } : undefined;
};
const region = async (name: string) => within(await screen.findByRole('region', { name }));
const versusRows = async () =>
  (await region('You vs. the Sixth Man'))
    .getAllByRole('row')
    .map((row) => [...row.children].map((cell) => cell.textContent));

it('opens from My picks, which stays marked, with one arrow back', async () => {
  const { user } = openApp('/picks');
  await user.click(await screen.findByRole('link', { name: 'See my stats' }));
  await screen.findByRole('heading', { level: 1, name: 'My stats' });
  expect(location()).toBe('/stats');
  const menu = within(screen.getByRole('navigation', { name: 'Main' }));
  expect(menu.getAllByRole('link').map((link) => link.getAttribute('aria-current'))).toEqual([
    null,
    null,
    null,
    'true',
    null,
  ]);
  expect(backLinks()).toEqual(['Back to My picks']);
  await user.click(screen.getByRole('link', { name: 'Back to My picks' }));
  expect(location()).toBe('/picks');
  expect(menu.getByRole('link', { name: 'My picks' })).toHaveAttribute('aria-current', 'page');
});

it('shows my record and both sides of the same games', async () => {
  answerWith({});
  openApp('/stats');
  const mine = await region('My record');
  expect(mine.getByText('62%')).toBeInTheDocument();
  expect(mine.getByText('Right in 18 of 29 finished picks')).toBeInTheDocument();
  expect(mine.getByText('1,195')).toBeInTheDocument();

  expect(await versusRows()).toEqual([
    ['', 'You', 'Sixth Man'],
    ['Correct', '64%', '56%'],
    ['Right', '16', '14'],
    ['Wrong', '9', '11'],
    ['Points', '175', '150'],
  ]);
  const versus = await region('You vs. the Sixth Man');
  expect(versus.getByText('You are ahead by 2 correct picks.')).toBeInTheDocument();
  expect(
    versus.getByText(/^From 25 finished games\. Only games you both picked count/),
  ).toBeInTheDocument();
});

it.each([
  [record(5, 5), record(6, 4), 'The Sixth Man is ahead by 1 correct pick.'],
  // Points don't decide it.
  [
    record(6, 4, 60),
    record(6, 4, 90),
    'You and the Sixth Man are level, with 6 correct picks each.',
  ],
])('says who is ahead in correct picks', async (me, bot, sentence) => {
  answerWith({ same_games: { me, bot } });
  openApp('/stats');
  expect(await screen.findByText(sentence)).toBeInTheDocument();
});

it('never shows a lead between two equal percentages', () => {
  expect(comparePercents(record(201, 199), record(200, 200))).toEqual(['50.2%', '50.0%']);
  expect(comparePercents(record(200, 200), record(200, 200))).toEqual(['50%', '50%']);
});

it('says so when there is no game we both picked', async () => {
  answerWith({ same_games: { me: record(0, 0), bot: record(0, 0) } });
  openApp('/stats');
  const versus = await region('You vs. the Sixth Man');
  expect(versus.getByText(/There is nothing to compare yet/)).toBeInTheDocument();
  expect(versus.queryByRole('table')).not.toBeInTheDocument();
  expect(screen.queryByText('0%')).not.toBeInTheDocument();
});

it.each([
  [0, false, /needs 3 more correct picks in a row/],
  [1, false, /needs 2 more correct picks in a row/],
  [2, false, /next one right and the Heat Check is on/],
  [3, true, /Every correct pick earns \+2/],
])('with a streak of %i, Heat Check on is %s', async (current_streak, isOn, text) => {
  answerWith({ current_streak });
  openApp('/stats');
  const streaks = await region('Correct picks in a row');
  expect(streaks.getAllByRole('definition').map((value) => value.textContent)).toEqual([
    `${current_streak}`,
    '6',
  ]);
  expect(streaks.getByText(text)).toBeInTheDocument();
  expect(streaks.queryByText(/Heat Check is on!/) !== null).toBe(isOn);
});

it('links my best team, with one arrow back to its link here', async () => {
  answerWith({});
  const { user } = openApp('/stats');
  const best = await region('Best team');
  expect(best.getByText('Right 4 of 5')).toBeInTheDocument();
  expect(document.querySelector('.best-team img')).toHaveAttribute(
    'src',
    STATS.best_team!.logo_url,
  );
  await user.click(best.getByRole('link', { name: 'New York Knicks' }));
  await screen.findByRole('heading', { level: 1, name: 'New York Knicks' });
  expect(backLinks()[0]).toBe('Back to My stats');
  goBack();
  const link = () => screen.findByRole('link', { name: 'New York Knicks' });
  await waitFor(async () => expect(await link()).toHaveFocus());
});

it('explains when there is no best team', async () => {
  answerWith({ best_team: null });
  openApp('/stats');
  expect(
    (await region('Best team')).getByText(/3 finished games.*at least one/),
  ).toBeInTheDocument();
});

it('has an explanation instead of zeros without finished picks', async () => {
  server.signUp();
  openApp('/stats');
  await screen.findByRole('heading', { name: 'No finished picks yet' });
  expect(screen.getByRole('link', { name: 'Pick a winner' })).toHaveAttribute('href', '/');
  expect(screen.queryByRole('region')).not.toBeInTheDocument();
});

it('agrees with My picks in the mock', async () => {
  const { me, same_games, best_streak } = server.send({ method: 'GET', url: '/me/stats' })
    .body as Stats;
  const { points } = server.send({ method: 'GET', url: '/me/picks' }).body as { points: number };
  expect(me.points).toBe(points);
  expect(finishedOf(same_games.me)).toBe(finishedOf(same_games.bot));
  expect(finishedOf(same_games.me)).toBeLessThan(finishedOf(me));
  expect(best_streak).toBeGreaterThanOrEqual(3);
});
const finishedOf = ({ correct, wrong }: Stats['me']) => correct + wrong;

it('tries again after an error, refreshes when shown, and keeps old numbers offline', async () => {
  answerWith({});
  const good = server.intercept;
  server.intercept = (name) => (name === 'GET /me/stats' ? 'html' : undefined);
  const { user } = openApp('/stats');
  await screen.findByRole('alert');
  server.intercept = good;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('62%')).toBeInTheDocument();

  answerWith({ me: record(19, 11) });
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByText('63%')).toBeInTheDocument();
  server.intercept = () => 'offline';
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByText(/This page may be out of date/)).toBeInTheDocument();
  expect(screen.getByText('63%')).toBeInTheDocument();
});
