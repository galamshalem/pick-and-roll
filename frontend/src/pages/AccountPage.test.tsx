import { screen, waitFor, within } from '@testing-library/react';
import { DEMO_USER } from '../../mock/api';
import type { PicksPage, User } from '../api/types';
import { backLinks, location, openApp, startServer, type TestServer } from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
});
afterEach(() => vi.useRealTimers());

const NEW_PASSWORD = 'brand-new-one';
const details = () => within(screen.getByRole('region', { name: 'Your details' }));
const detail = (name: string) => details().getByText(name).nextElementSibling;
const logInWith = (password: string) =>
  server.api.handle({
    method: 'POST',
    url: '/auth/login',
    body: { email: DEMO_USER.email, password },
  });

async function openAccount() {
  server.logIn();
  const { user } = openApp('/account');
  await screen.findByRole('heading', { level: 1, name: 'My account' });
  const current = screen.getByLabelText('Current password');
  const next = screen.getByLabelText('New password');
  const change = screen.getByRole('button', { name: 'Change password' });
  return { user, current, next, change };
}

it('asks for a login first', async () => {
  openApp('/account');
  expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
});

it('opens from the username in the header and shows the account', async () => {
  server.logIn();
  const { user } = openApp('/');
  const link = await screen.findByRole('link', { name: 'My account: demo' });
  expect(link).not.toHaveAttribute('aria-current');
  await user.click(link);
  expect(await screen.findByRole('heading', { level: 1, name: 'My account' })).toBeInTheDocument();
  expect(link).toHaveAttribute('aria-current', 'page');
  expect(backLinks()).toEqual(['Vote']);

  expect(detail('Username')).toHaveTextContent('demo');
  expect(detail('Email')).toHaveTextContent(DEMO_USER.email);
  expect(detail('Joined')).toHaveTextContent('September 26, 2026');
  const { points } = server.send({ method: 'GET', url: '/me/picks' }).body as PicksPage;
  await waitFor(() => expect(detail('Total points')).toHaveTextContent(`${points}`));
  expect(detail('Locked picks')).toHaveTextContent('50');
  await user.click(screen.getByRole('link', { name: 'See my picks' }));
  expect(location()).toBe('/picks');
});

it('says so when an old account has no email address', async () => {
  const me: User = { id: 1, username: 'old', email: null, created_at: '2026-12-01T12:00:00Z' };
  server.intercept = (name) => (name === 'GET /auth/me' ? { status: 200, body: me } : undefined);
  await openAccount();
  expect(detail('Email')).toHaveTextContent('None');
});

it('still works when the picks fail to load', async () => {
  server.intercept = (name) => (name.startsWith('GET /me/picks') ? 'html' : undefined);
  const { user, change } = await openAccount();
  expect(await screen.findByRole('alert')).toHaveTextContent("Your points and picks didn't load.");
  expect(detail('Total points')).toHaveTextContent('Not available');
  expect(detail('Username')).toHaveTextContent('demo');
  expect(change).toBeEnabled();
  server.intercept = null;
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(detail('Locked picks')).toHaveTextContent('50'));
});

it('has the only button to log out, in a part of its own', async () => {
  const { user } = await openAccount();
  const button = screen.getByRole('button', { name: 'Log out' });
  const part = screen.getByRole('region', { name: 'Log out' });
  expect(part).toContainElement(button);
  expect(part).toHaveTextContent('You are logged in as demo in this browser.');
  await user.click(button);
  expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
});

it('stays logged in and says so beside the button when logging out fails', async () => {
  const { user } = await openAccount();
  const button = screen.getByRole('button', { name: 'Log out' });
  server.intercept = (name) => (name === 'POST /auth/logout' ? 'offline' : undefined);
  await user.click(button);
  const part = within(screen.getByRole('region', { name: 'Log out' }));
  expect(await part.findByRole('alert')).toHaveTextContent('You are still logged in.');
  expect(button).toHaveFocus();
  expect(location()).toBe('/account');
  server.intercept = null;
  await user.click(button);
  expect(await screen.findByRole('heading', { name: 'Log in' })).toBeInTheDocument();
});

it('changes the password, and logs out only the other browsers', async () => {
  const { user, current, next, change } = await openAccount();
  const other = logInWith(DEMO_USER.password).session!;
  await user.click(screen.getByLabelText('Show passwords'));
  expect(current).toHaveAttribute('type', 'text');
  await user.type(current, DEMO_USER.password);
  await user.type(next, NEW_PASSWORD);
  await user.click(change);

  const message = await screen.findByText('Password changed. Other browsers were logged out.');
  expect(screen.getAllByRole('status')).toContain(message.parentElement);
  expect(current).toHaveValue('');
  expect(next).toHaveValue('');
  expect(next).toHaveAttribute('type', 'password');
  expect(change).toHaveFocus();
  expect(server.send({ method: 'GET', url: '/auth/me' }).status).toBe(200);
  expect(server.api.handle({ method: 'GET', url: '/auth/me', session: other }).status).toBe(401);
  expect(logInWith(DEMO_USER.password).status).toBe(401);
  expect(logInWith(NEW_PASSWORD).status).toBe(200);
});

it('shows a wrong current password at its field, without logging out', async () => {
  const { user, current, next, change } = await openAccount();
  await user.type(current, 'not-the-one');
  await user.type(next, NEW_PASSWORD);
  await user.click(change);
  await waitFor(() =>
    expect(current).toHaveAccessibleDescription('That is not your current password.'),
  );
  expect(current).toHaveFocus();
  expect(location()).toBe('/account');
  expect(screen.queryByText(/Password changed/)).not.toBeInTheDocument();
});

it('says how long to wait after too many wrong passwords, and keeps what was typed', async () => {
  const { user, current, next, change } = await openAccount();
  const body = { current_password: 'not-the-one', new_password: NEW_PASSWORD };
  for (let n = 0; n < 10; n += 1) server.send({ method: 'POST', url: '/auth/password', body });
  await user.type(current, DEMO_USER.password);
  await user.type(next, NEW_PASSWORD);
  await user.click(change);
  expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 15 minutes.');
  expect(current).toHaveValue(DEMO_USER.password);
  expect(next).toHaveValue(NEW_PASSWORD);
  expect(change).toHaveAttribute('aria-disabled', 'false');
  expect(location()).toBe('/account');
});

it('checks the rules before sending anything', async () => {
  const { user, current, next, change } = await openAccount();
  expect(next).toHaveAccessibleDescription('At least 8 characters.');
  await user.type(next, 'short');
  await user.click(change);
  expect(current).toHaveAccessibleDescription('Enter your current password.');
  expect(current).toHaveFocus();
  expect(next).toHaveAccessibleDescription('Use at least 8 characters.');
  expect(server.count('POST /auth/password')).toBe(0);
});

it('sends the form once, and reports a failure without emptying it', async () => {
  const { user, current, next, change } = await openAccount();
  let answer: (value: 'offline') => void = () => {};
  server.intercept = (name) =>
    name === 'POST /auth/password' ? new Promise<never>((_, no) => (answer = no)) : undefined;
  await user.type(current, DEMO_USER.password);
  await user.type(next, `${NEW_PASSWORD}{Enter}`);
  expect(change).toHaveAttribute('aria-disabled', 'true');
  await user.click(change);
  await user.type(next, '{Enter}');
  expect(server.count('POST /auth/password')).toBe(1);

  answer('offline');
  expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the server");
  expect(change).toHaveAttribute('aria-disabled', 'false');
  expect(next).toHaveValue(NEW_PASSWORD);
});

it('tells password managers which account it is', async () => {
  const { current, next } = await openAccount();
  const name = current.closest('form')!.querySelector('[autocomplete="username"]');
  expect(name).toHaveValue(DEMO_USER.email);
  expect(name).not.toBeVisible();
  expect(current).toHaveAttribute('autocomplete', 'current-password');
  expect(next).toHaveAttribute('autocomplete', 'new-password');
});
