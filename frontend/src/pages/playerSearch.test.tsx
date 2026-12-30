import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { PlayerSummary } from '../api/types';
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

const LIST = 'GET /players';
const playerBox = () => screen.findByRole('searchbox', { name: 'Find a player' });
const teamBox = () => screen.getByRole('searchbox', { name: 'Find a team' });
const findResults = async () => within(await screen.findByRole('list', { name: 'Players' }));
const everybody = () => server.send({ method: 'GET', url: '/players' }).body as PlayerSummary[];
const answerWith = (body: unknown, status = 200) => {
  server.intercept = (name) => (name === LIST ? { status, body } : undefined);
};
const made = (count: number): PlayerSummary[] =>
  Array.from({ length: count }, (_, index) => ({
    ...everybody()[0]!,
    id: `made-${index}`,
    name: `Zed Number${index}`,
  }));

it('asks for the players when a search starts, and only once', async () => {
  const { user } = openApp('/teams');
  const box = await playerBox();
  expect(server.count(LIST)).toBe(0);
  await user.click(box);
  await waitFor(() => expect(server.count(LIST)).toBe(1));
  // Looking at the box changes nothing yet.
  expect(screen.getByRole('region', { name: 'East' })).toBeInTheDocument();

  await user.type(box, 'vuceric');
  const results = await findResults();
  expect(results.getByRole('link')).toHaveAccessibleName('Dominik Vučerić F Golden State Warriors');
  expect(screen.getByText('1 player')).toHaveAttribute('role', 'status');
  expect(screen.queryByRole('region', { name: 'East' })).not.toBeInTheDocument();

  await user.clear(box);
  expect(screen.getByRole('region', { name: 'East' })).toBeInTheDocument();
  await user.type(box, 'vale');
  await findResults();
  expect(server.count(LIST)).toBe(1);
});

it('shows photo, number, position and team in one link', async () => {
  openApp('/teams?player=marcus+vale');
  const link = (await findResults()).getByRole('link', {
    name: 'Marcus Vale #0 G Golden State Warriors',
  });
  expect(link).toHaveAttribute('href', '/players/GS-1');
  expect(link.querySelectorAll('img')).toHaveLength(2);
  expect(await playerBox()).toHaveValue('marcus vale');
});

it('lets one search empty the other, also in the address', async () => {
  const { user } = openApp('/teams?q=ny');
  await user.type(await playerBox(), 'vale');
  expect(teamBox()).toHaveValue('');
  expect(location()).toBe('/teams?player=vale');
  await findResults();

  await user.type(teamBox(), 'ny');
  expect(await playerBox()).toHaveValue('');
  expect(location()).toBe('/teams?q=ny');
  expect(screen.getByText('1 of 30 teams')).toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Players' })).not.toBeInTheDocument();
});

it('shows one search for an address with both', async () => {
  openApp('/teams?q=ny&player=vale');
  await findResults();
  expect(teamBox()).toHaveValue('');
});

it('shows the standings while there are no letters to look for', async () => {
  openApp('/teams?player=.');
  expect(await screen.findByRole('region', { name: 'East' })).toBeInTheDocument();
});

it('puts names that start that way first', async () => {
  const [one] = everybody() as [PlayerSummary];
  const names = ['Bryan Hill', 'Andre Diaz', 'Dan Ray', 'Luka Antić'];
  answerWith(names.map((name) => ({ ...one, id: name, name, jersey: null, position: null })));
  openApp('/teams?player=an');
  const links = (await findResults()).getAllByRole('link');
  expect(links.map((link) => link.querySelector('.found-name')?.textContent.trim())).toEqual([
    'Andre Diaz',
    'Luka Antić',
    'Bryan Hill',
    'Dan Ray',
  ]);
});

it.each([
  [2, 2, '2 players'],
  [20, 20, '20 players'],
  [21, 20, '20 of 21 players. Keep typing to see fewer.'],
])('for %i matches shows %i rows and "%s"', async (count, rows, status) => {
  answerWith(made(count));
  openApp('/teams?player=zed');
  expect((await findResults()).getAllByRole('link')).toHaveLength(rows);
  expect(screen.getByText(status)).toHaveAttribute('role', 'status');
});

it('says when nobody matches', async () => {
  openApp('/teams?player=zzz');
  expect(await screen.findByText('No player matches. Check the spelling.')).toBeInTheDocument();
  expect(screen.queryByRole('list', { name: 'Players' })).not.toBeInTheDocument();
});

it('shows a player whose team is not in the list', async () => {
  answerWith([{ ...everybody()[0]!, id: '1', name: 'Al Moved', jersey: '3', team_id: '999' }]);
  openApp('/teams?player=moved');
  expect((await findResults()).getByRole('link')).toHaveAccessibleName(/^Al Moved #3 \w$/);
});

it('finds players without a team, with a sign in its place', async () => {
  const { user } = openApp('/teams?player=brask');
  expect((await findResults()).getByRole('link')).toHaveAccessibleName('Anton Brask C Retired');
  await user.clear(await playerBox());
  await user.type(await playerBox(), 'castelbianco');
  expect((await findResults()).getByRole('link')).toHaveAccessibleName(
    'Massimiliano Castelbianco-Montefeltro #30 F Not on a team',
  );
});

it('never shows the sign for a team that is missing, or with a server that knows no sign', async () => {
  const { roster_status, ...old } = { ...everybody()[0]!, name: 'Al Moved', team_id: '999' };
  expect(roster_status).toBe('on_team');
  answerWith([
    { ...old, id: '1', roster_status },
    { ...old, id: '2' },
  ]);
  openApp('/teams?player=moved');
  expect((await findResults()).getAllByRole('link')).toHaveLength(2);
  expect(document.body).not.toHaveTextContent(/Not on a team|Retired/);
});

it('says so while the players load', async () => {
  let answer: (response: { status: number; body: unknown }) => void = () => {};
  const body = everybody();
  server.intercept = (name) =>
    name === LIST ? new Promise((resolve) => (answer = resolve)) : undefined;
  openApp('/teams?player=vale');
  expect(await screen.findByText(/Loading players/)).toBeInTheDocument();
  await waitFor(() => expect(server.count(LIST)).toBe(1));
  answer({ status: 200, body });
  await findResults();
});

it('survives a backend without the list, and can try again', async () => {
  // What FastAPI says about an address it doesn't know.
  answerWith({ detail: 'Not Found' }, 404);
  const { user } = openApp('/teams?player=vale');
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');

  // The search for teams still works.
  await user.type(teamBox(), 'ny');
  expect(screen.getByText('1 of 30 teams')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();

  await user.type(await playerBox(), 'vale');
  server.intercept = null;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await findResults();
});

it('says when no players have loaded into the backend yet', async () => {
  answerWith([]);
  const { user } = openApp('/teams?player=vale');
  await screen.findByRole('heading', { name: 'No players have loaded yet' });
  expect(screen.queryByText(/No player matches/)).not.toBeInTheDocument();
  server.intercept = null;
  await user.click(screen.getByRole('button', { name: 'Check again' }));
  await findResults();
});

describe('the way back from a player', () => {
  const row = () => screen.queryByRole('link', { name: /^Marcus Vale/ });
  const openVale = async () => {
    const app = openApp('/teams?player=mar');
    await app.user.click((await findResults()).getByRole('link', { name: /^Marcus Vale/ }));
    await screen.findByRole('heading', { level: 1, name: 'Marcus Vale' });
    return app;
  };

  it('is one arrow to the same search and row, also when the players arrive late', async () => {
    const { user } = await openVale();
    expect(backLinks()).toEqual(['Back to all teams']);

    let answer: (response: { status: number; body: unknown }) => void = () => {};
    const body = everybody();
    server.intercept = (name) =>
      name === LIST ? new Promise((resolve) => (answer = resolve)) : undefined;
    await user.click(screen.getByRole('link', { name: 'Back to all teams' }));
    await screen.findByText(/Loading players/);
    await waitFor(() => expect(server.count(LIST)).toBe(2));
    answer({ status: 200, body });
    await waitFor(() => expect(row()).toHaveFocus());
    expect(location()).toBe('/teams?player=mar');
    expect(await playerBox()).toHaveValue('mar');
  });

  it('also works when the teams arrive last', async () => {
    const { user } = await openVale();
    let answer: (response: { status: number; body: unknown }) => void = () => {};
    const body = server.send({ method: 'GET', url: '/teams' }).body;
    server.intercept = (name) =>
      name === 'GET /teams' ? new Promise((resolve) => (answer = resolve)) : undefined;
    await user.click(screen.getByRole('link', { name: 'Back to all teams' }));
    await waitFor(() => expect(server.count(LIST)).toBe(2));
    answer({ status: 200, body });
    await waitFor(() => expect(row()).toHaveFocus());
  });

  it("works with the browser's Back button", async () => {
    await openVale();
    goBack();
    await waitFor(() => expect(row()).toHaveFocus());
    expect(location()).toBe('/teams?player=mar');
  });

  it('does not take the focus from somebody who types on', async () => {
    const { user } = await openVale();
    await user.click(screen.getByRole('link', { name: 'Back to all teams' }));
    await waitFor(() => expect(row()).toHaveFocus());
    await user.type(await playerBox(), 'cus');
    expect(await playerBox()).toHaveFocus();
    fireEvent(document, new Event('visibilitychange'));
    expect(await playerBox()).toHaveFocus();
  });
});
