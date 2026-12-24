import { screen, waitFor } from '@testing-library/react';
import { DEMO_USER } from '../../mock/api';
import { location, openApp, passTime, startServer, type TestServer } from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
});
afterEach(() => vi.useRealTimers());

it('asks for a login first, then goes to the page that was wanted', async () => {
  const { user } = openApp('/picks');
  await user.type(await screen.findByLabelText('Username'), DEMO_USER.username);
  expect(location()).toBe('/login');
  // Nobody was logged in, so nothing has ended.
  expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();

  await user.type(screen.getByLabelText('Password'), DEMO_USER.password);
  await user.click(screen.getByRole('button', { name: 'Log in' }));
  expect(await screen.findByRole('heading', { name: 'My picks' })).toBeInTheDocument();
  expect(location()).toBe('/picks');
});

it('keeps a logged-in user away from the login page', async () => {
  server.logIn();
  openApp('/login');
  expect(await screen.findByRole('heading', { name: 'Tonight' })).toBeInTheDocument();
});

it('shows a wrong password as a message and keeps what was typed', async () => {
  const { user } = openApp('/login');
  await user.type(await screen.findByLabelText('Username'), 'demo');
  await user.type(screen.getByLabelText('Password'), 'not-the-one');
  await user.click(screen.getByRole('button', { name: 'Log in' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Wrong username or password.');
  expect(screen.getByLabelText('Username')).toHaveValue('demo');
});

it('checks the contract rules before sending anything', async () => {
  const { user } = openApp('/register');
  const username = await screen.findByLabelText('Username');
  await user.type(username, 'a b');
  await user.type(screen.getByLabelText('Password'), 'short');
  await user.click(screen.getByRole('button', { name: 'Create account' }));

  expect(username).toHaveAccessibleDescription('Use 3 to 20 letters, numbers or underscores.');
  expect(username).toHaveFocus();
  expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
    'Use at least 8 characters.',
  );
  expect(server.count('POST /auth/register')).toBe(0);
});

it('registers, and explains a taken username', async () => {
  const { user } = openApp('/register');
  const username = await screen.findByLabelText('Username');
  await user.type(username, 'demo');
  await user.type(screen.getByLabelText('Password'), 'long-enough');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('That username is taken.');

  await user.type(username, '_2');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  expect(await screen.findByRole('heading', { name: 'Tonight' })).toBeInTheDocument();
  expect(screen.getByText('demo_2')).toBeInTheDocument();
});

it('puts a 422 from the server on its field', async () => {
  server.intercept = (name) =>
    name === 'POST /auth/register'
      ? {
          status: 422,
          body: { detail: [{ loc: ['body', 'password'], msg: 'Too common', type: 'value_error' }] },
        }
      : undefined;
  const { user } = openApp('/register');
  await user.type(await screen.findByLabelText('Username'), 'rookie');
  await user.type(screen.getByLabelText('Password'), 'long-enough');
  await user.click(screen.getByRole('button', { name: 'Create account' }));
  await waitFor(() =>
    expect(screen.getByLabelText('Password')).toHaveAccessibleDescription('Too common'),
  );
});

it('offers a retry, not a login page, when the session check fails', async () => {
  server.logIn();
  server.intercept = () => 'offline';
  const { user } = openApp('/');
  expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the server");
  expect(location()).toBe('/');

  server.intercept = null;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('heading', { name: 'Tonight' })).toBeInTheDocument();
});

it('logs out', async () => {
  server.logIn();
  const { user } = openApp('/');
  await user.click(await screen.findByRole('button', { name: 'Log out' }));
  expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
  expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();
  expect(server.send({ method: 'GET', url: '/auth/me' }).status).toBe(401);
});

it('stays logged in and says so when logging out fails', async () => {
  server.logIn();
  const { user } = openApp('/');
  const button = await screen.findByRole('button', { name: 'Log out' });
  server.intercept = (name) => (name === 'POST /auth/logout' ? 'offline' : undefined);
  await user.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('You are still logged in.');
  expect(button).toBeEnabled();
});

it('returns to the login page with an explanation when the session ends', async () => {
  server.logIn();
  openApp('/');
  await screen.findByRole('article', { name: 'Chicago Bulls at Milwaukee Bucks' });
  server.api.expireSessions();
  await passTime(31_000);
  expect(await screen.findByText(/Your session has ended/)).toBeInTheDocument();
  expect(location()).toBe('/login');
});
