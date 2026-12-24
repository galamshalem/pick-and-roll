import { act, screen, waitFor } from '@testing-library/react';
import { openApp, startServer, type TestServer } from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
});
afterEach(() => vi.useRealTimers());

const sign = () => screen.queryByRole('complementary', { name: 'About these games' });
const health = (body: unknown) => (name: string) =>
  name === 'GET /health' ? { status: 200, body } : undefined;

it.each(['/login', '/register'])('is on %s, and says the accounts are separate', async (url) => {
  openApp(url);
  await waitFor(() =>
    expect(sign()).toHaveTextContent(
      'Sample games Real games moved to the days around today. This version has its own accounts.',
    ),
  );
});

it.each(['/', '/games/t-scheduled', '/teams', '/bot', '/picks', '/account', '/nowhere'])(
  'is on %s',
  async (url) => {
    server.logIn();
    openApp(url);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() =>
      expect(sign()).toHaveTextContent(/^Sample games Real games moved to the days around today.$/),
    );
  },
);

it.each([
  ['with real games', health({ status: 'ok', sample_data: false })],
  ['when an older server does not say', health({ status: 'ok' })],
  ['when the question fails', (name: string) => (name === 'GET /health' ? 'offline' : undefined)],
] as [string, TestServer['intercept']][])('is not there %s', async (_name, intercept) => {
  server.logIn();
  server.intercept = intercept;
  openApp('/');
  await screen.findByRole('list', { name: 'Games' });
  expect(server.count('GET /health')).toBe(1);
  expect(sign()).not.toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('follows a switch of the backend when the tab gets focus', async () => {
  server.logIn();
  openApp('/');
  await waitFor(() => expect(sign()).toBeInTheDocument());
  server.intercept = health({ status: 'ok', sample_data: false });
  act(() => void window.dispatchEvent(new Event('focus')));
  await waitFor(() => expect(sign()).not.toBeInTheDocument());
  server.intercept = null;
  act(() => void window.dispatchEvent(new Event('focus')));
  await waitFor(() => expect(sign()).toBeInTheDocument());
});
