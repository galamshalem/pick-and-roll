import { screen, within } from '@testing-library/react';
import { location, openApp, startServer, type TestServer } from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
});
afterEach(() => vi.useRealTimers());

const rows = () => screen.findAllByRole('listitem');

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
  expect(ahead).toHaveTextContent('You picked Houston Rockets');
  expect(live).toHaveTextContent('You picked New York Knicks');
  expect(live).toHaveTextContent('Waiting');
  expect(tonightWrong).toHaveTextContent('Wrong');
  expect(tonightRight).toHaveTextContent('Correct');
  expect(cancelled).toHaveTextContent('Void');
  expect(postponed).toHaveTextContent('Postponed');
  expect(noForecast).toHaveTextContent('No Sixth Man forecast');
  expect(wrong).toHaveTextContent('Wrong0 points');
  expect(heat).toHaveTextContent('+12 pointsHeat Check +2');
  expect(upset).toHaveTextContent('+15 pointsupset +5');
  expect(
    within(upset!).getByRole('link', { name: /Dallas Mavericks at Minnesota/ }),
  ).toHaveAttribute('href', '/games/y-upset');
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
