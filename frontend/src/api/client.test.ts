import caddyfile from '../../Caddyfile?raw';
import { getGame, listGames, lockPick, login, register, setSessionExpiredHandler } from './client';
import {
  ApiError,
  describeError,
  errorFromBody,
  NetworkError,
  ServerError,
  SessionExpiredError,
  ValidationError,
} from './errors';
import { BUSY } from '../test/harness';

function answer(status: number, body: unknown) {
  const fetch = vi.fn((..._args: [string, RequestInit]) =>
    Promise.resolve(
      new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
    ),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const details = { email: 'ann@example.com', username: 'ann', password: 'long-enough' };

it('sends same-origin requests under /api and leaves the date out when asking for today', async () => {
  const fetch = answer(200, { date: '2026-12-24', games: [] });
  await listGames(null);
  await listGames('2026-12-25');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/api/games',
    '/api/games?date=2026-12-25',
  ]);
  expect(fetch.mock.calls[0]![1].credentials).toBe('same-origin');
});

it('sends the chosen side as JSON', async () => {
  const fetch = answer(201, {});
  await lockPick('a/b', 'home');
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe('/api/games/a%2Fb/pick');
  expect(init).toMatchObject({ method: 'POST', body: '{"side":"home"}' });
});

it('turns contract errors into a code and a message', async () => {
  answer(409, { code: 'username_taken', message: 'That username is taken.' });
  const error = await register(details).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status: 409, code: 'username_taken' });
  expect(describeError(error)).toBe('That username is taken.');
});

it('turns a 422 into messages by field', async () => {
  answer(422, {
    detail: [{ loc: ['body', 'username'], msg: 'Bad name', type: 'string_pattern_mismatch' }],
  });
  const error = await register(details).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ValidationError);
  expect((error as ValidationError).fields).toEqual({ username: 'Bad name' });
});

it('reports an ended session, but not for a wrong password', async () => {
  const expired = vi.fn();
  const stop = setSessionExpiredHandler(expired);
  answer(401, { code: 'invalid_credentials', message: 'Wrong email or password.' });

  await expect(login(details)).rejects.toBeInstanceOf(ApiError);
  expect(expired).not.toHaveBeenCalled();

  await expect(getGame('1')).rejects.toBeInstanceOf(SessionExpiredError);
  expect(expired).toHaveBeenCalledOnce();
  stop();
});

it.each([
  ['an HTML error page', 502, '<h1>secret</h1>'],
  ['a server error with a JSON body', 500, { code: 'x', message: 'secret' }],
  ['an unknown JSON shape', 400, { oops: 'secret' }],
  ['a success that is not JSON', 200, 'secret'],
])('never shows the body of %s', async (_name, status, body) => {
  answer(status, body);
  const error = await getGame('1').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ServerError);
  expect(describeError(error)).not.toContain('secret');
});

it('says that the backend is busy when it says so, and still counts it as a lost answer', async () => {
  answer(BUSY.status, BUSY.body);
  const error = await getGame('1').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(NetworkError);
  expect(describeError(error)).toBe("We're very busy. Try again in a moment.");
});

it('says that the server is out of reach when the web server says so', () => {
  const body = /respond `(.+)` 503/.exec(caddyfile)?.[1];
  const error = errorFromBody(503, JSON.parse(body!));
  expect(error).toBeInstanceOf(NetworkError);
  expect(describeError(error)).toBe("Can't reach the server. Try again in a moment.");
});

it.each([undefined, '', { secret: 1 }])('needs a message that is text: %o', (message) => {
  const error = errorFromBody(503, { code: 'backend_unavailable', message });
  expect(error).toBeInstanceOf(NetworkError);
  expect(describeError(error)).toMatch(/^Can't reach the server\. Check your connection/);
});

it('reports a request that got no answer', async () => {
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  await expect(getGame('1')).rejects.toBeInstanceOf(NetworkError);
});
