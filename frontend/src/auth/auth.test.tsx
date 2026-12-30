import { screen, waitFor } from '@testing-library/react';
import { DEMO_USER, type MockResponse } from '../../mock/api';
import { BUSY, location, openApp, passTime, startServer, type TestServer } from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
});
afterEach(() => vi.useRealTimers());

it('asks for a login first, then goes to the page that was wanted', async () => {
  const { user } = openApp('/picks');
  await user.type(await screen.findByLabelText('Email'), DEMO_USER.email);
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
  expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
});

it('shows a wrong password as a message and keeps what was typed', async () => {
  const { user } = openApp('/login');
  await user.type(await screen.findByLabelText('Email'), 'nobody@example.com');
  await user.type(screen.getByLabelText('Password'), 'not-the-one');
  await user.click(screen.getByRole('button', { name: 'Log in' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email or password.');
  expect(screen.getByLabelText('Email')).toHaveValue('nobody@example.com');
});

it('says that the server is busy, keeps what was typed and works on the next try', async () => {
  const { user } = openApp('/login');
  await user.type(await screen.findByLabelText('Email'), DEMO_USER.email);
  await user.type(screen.getByLabelText('Password'), DEMO_USER.password);
  server.intercept = (name) => (name === 'POST /auth/login' ? BUSY : undefined);
  const button = screen.getByRole('button', { name: 'Log in' });
  await user.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /^We're very busy\. Try again in a moment\.$/,
  );
  expect(screen.getByLabelText('Email')).toHaveValue(DEMO_USER.email);
  server.intercept = null;
  await user.click(button);
  expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
});

it('says how long to wait after too many wrong passwords, and works again after that', async () => {
  const body = { email: DEMO_USER.email, password: 'not-the-one' };
  for (let n = 0; n < 10; n += 1) server.send({ method: 'POST', url: '/auth/login', body });
  const { user } = openApp('/login');
  const email = await screen.findByLabelText('Email');
  const password = screen.getByLabelText('Password');
  const button = screen.getByRole('button', { name: 'Log in' });
  await user.type(email, DEMO_USER.email);
  await user.type(password, DEMO_USER.password);
  await user.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Too many attempts. Try again in 15 minutes.',
  );
  expect(email).toHaveValue(DEMO_USER.email);
  expect(password).toHaveValue(DEMO_USER.password);
  expect(button).toBeEnabled();

  await passTime(15 * 60_000);
  await user.click(button);
  expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
});

it('says the same when too many accounts were made', async () => {
  for (let n = 0; n < 30; n += 1) server.signUp(`player_${n}`);
  server.send({ method: 'POST', url: '/auth/logout' });
  const { user } = openApp('/register');
  await user.type(await screen.findByLabelText('Email'), 'late@example.com');
  await user.type(screen.getByLabelText('Username'), 'late');
  await user.type(screen.getByLabelText('Password'), 'long-enough');
  const button = screen.getByRole('button', { name: 'Create account' });
  await user.click(button);
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 60 minutes.');
  expect(screen.getByLabelText('Email')).toHaveValue('late@example.com');
  expect(screen.getByLabelText('Username')).toHaveValue('late');
  expect(screen.getByLabelText('Password')).toHaveValue('long-enough');
  expect(button).toBeEnabled();
});

it('checks the contract rules before sending anything', async () => {
  const { user } = openApp('/register');
  const email = await screen.findByLabelText('Email');
  const username = screen.getByLabelText('Username');
  await user.type(email, 'ann@example');
  await user.type(username, 'a b');
  await user.type(screen.getByLabelText('Password'), 'short');
  await user.click(screen.getByRole('button', { name: 'Create account' }));

  expect(username).toHaveAccessibleDescription('Use 3 to 20 letters, numbers or underscores.');
  expect(email).toHaveAccessibleDescription('Enter a full email address, like name@example.com.');
  expect(email).toHaveFocus();
  expect(screen.getByLabelText('Password')).toHaveAccessibleDescription(
    'Use at least 8 characters.',
  );
  expect(server.count('POST /auth/register')).toBe(0);
});

it('registers, and explains a taken address and a taken username at their fields', async () => {
  const { user } = openApp('/register');
  const email = await screen.findByLabelText('Email');
  const username = screen.getByLabelText('Username');
  const create = screen.getByRole('button', { name: 'Create account' });
  expect(username).toHaveAccessibleDescription(/Your friends will see it/);
  await user.type(email, 'Demo@Example.com');
  await user.type(username, 'demo');
  await user.type(screen.getByLabelText('Password'), 'long-enough');
  await user.click(create);
  await waitFor(() =>
    expect(email).toHaveAccessibleDescription('That email address already has an account.'),
  );
  expect(email).toHaveFocus();

  await user.clear(email);
  await user.type(email, '  new@example.com ');
  await user.click(create);
  await waitFor(() => expect(username).toHaveAccessibleDescription('That username is taken.'));
  expect(username).toHaveFocus();
  expect(email).toBeValid();

  await user.type(username, '_2');
  await user.click(create);
  expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
  expect(screen.getByText('demo_2')).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent('new@example.com');
  expect(server.send({ method: 'GET', url: '/auth/me' }).body).toMatchObject({
    email: 'new@example.com',
  });
});

it('keeps the email address when switching forms, but never the password', async () => {
  const { user } = openApp('/picks');
  await user.type(await screen.findByLabelText('Email'), DEMO_USER.email);
  await user.type(screen.getByLabelText('Password'), DEMO_USER.password);
  expect(screen.queryByLabelText('Username')).not.toBeInTheDocument();
  await user.click(screen.getByRole('link', { name: 'Create an account' }));

  expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument();
  expect(screen.getByLabelText('Email')).toHaveValue(DEMO_USER.email);
  expect(screen.getByLabelText('Password')).toHaveValue('');
  await user.type(screen.getByLabelText('Password'), 'something-else');
  await user.click(screen.getByRole('link', { name: 'Log in' }));

  expect(screen.getByLabelText('Email')).toHaveValue(DEMO_USER.email);
  expect(screen.getByLabelText('Password')).toHaveValue('');
  await user.type(screen.getByLabelText('Password'), DEMO_USER.password);
  await user.click(screen.getByRole('button', { name: 'Log in' }));
  expect(await screen.findByRole('heading', { name: 'My picks' })).toBeInTheDocument();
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
  await user.type(await screen.findByLabelText('Email'), 'rookie@example.com');
  await user.type(screen.getByLabelText('Username'), 'rookie');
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
  expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
});

it('logs out, and the next login starts at Vote', async () => {
  server.logIn();
  const { user } = openApp('/account');
  await user.click(await screen.findByRole('button', { name: 'Log out' }));
  expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
  expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();
  expect(server.send({ method: 'GET', url: '/auth/me' }).status).toBe(401);

  await user.type(screen.getByLabelText('Email'), DEMO_USER.email);
  await user.type(screen.getByLabelText('Password'), DEMO_USER.password);
  await user.click(screen.getByRole('button', { name: 'Log in' }));
  expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
  expect(location()).toBe('/');
});

it.each(['before', 'after'])(
  'starts at Vote too when another answer says 401 just %s the logout is done',
  async (when) => {
    server.logIn();
    const answers: Record<string, (answer: MockResponse) => void> = {};
    const later = (name: string) =>
      new Promise<MockResponse>((resolve) => {
        answers[name] = resolve;
      });
    server.intercept = (name) => {
      if (name.startsWith('GET /me/picks')) return later('picks');
      return name === 'POST /auth/logout' ? later('logout') : undefined;
    };
    const { user } = openApp('/account');
    await user.click(await screen.findByRole('button', { name: 'Log out' }));
    const done = server.send({ method: 'POST', url: '/auth/logout' });
    const refused = server.send({ method: 'GET', url: '/me/picks' });
    expect([done.status, refused.status]).toEqual([204, 401]);
    if (when === 'after') answers.logout!(done);
    answers.picks!(refused);
    if (when === 'before') await passTime(100);
    answers.logout!(done);

    await user.type(await screen.findByLabelText('Email'), DEMO_USER.email);
    expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();
    server.intercept = null;
    await user.type(screen.getByLabelText('Password'), DEMO_USER.password);
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
  },
);

it('returns to the login page with an explanation when the session ends', async () => {
  server.logIn();
  openApp('/');
  await screen.findByRole('link', { name: /^Chicago Bulls/ });
  server.api.expireSessions();
  await passTime(31_000);
  expect(await screen.findByText(/Your session has ended/)).toBeInTheDocument();
  expect(location()).toBe('/login');
});
