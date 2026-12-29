import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { createMockApi, DEMO_USER, type MockRequest, type MockResponse } from '../../mock/api';
import { App } from '../App';
import type { Game } from '../api/types';

/** 8 PM on December 24 in New York, but already December 25 in the test's time zone. */
export const NOW = new Date('2026-12-25T01:00:00Z');
export const TODAY = '2026-12-24';

/** What the backend says when too many people use it at once. */
export const BUSY: MockResponse = {
  status: 503,
  body: { code: 'backend_unavailable', message: "We're very busy. Try again in a moment." },
};

type Answer = MockResponse | 'offline' | 'html' | Promise<MockResponse>;

/** Runs the app against the mock API. `intercept` lets a test replace some answers. */
export function startServer() {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
  const api = createMockApi();
  const requests: string[] = [];
  let session: string | undefined;

  function send(request: Omit<MockRequest, 'session'>): MockResponse {
    const answer = api.handle({ ...request, session });
    if (answer.session !== undefined) session = answer.session ?? undefined;
    return answer;
  }

  const server = {
    api,
    requests,
    send,
    intercept: null as ((name: string) => Answer | undefined) | null,
    logIn: () => send({ method: 'POST', url: '/auth/login', body: DEMO_USER }),
    signUp: (username = 'rookie') =>
      send({
        method: 'POST',
        url: '/auth/register',
        body: { email: `${username}@example.com`, username, password: 'long-enough' },
      }),
    game: (id: string) => send({ method: 'GET', url: `/games/${id}` }).body as Game,
    count: (name: string) => requests.filter((other) => other === name).length,
  };

  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = input.replace(/^\/api/, '');
    const method = init.method ?? 'GET';
    const name = `${method} ${url}`;
    requests.push(name);
    const answer =
      (await server.intercept?.(name)) ?? send({ method, url, body: await readBody(init.body) });
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (answer === 'offline') throw new TypeError('Failed to fetch');
    if (answer === 'html') return new Response('<h1>secret stack trace</h1>', { status: 502 });
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
      status: answer.status,
    });
  });
  return server;
}

/** A file reaches the mock as a data: address. */
async function readBody(body: RequestInit['body']): Promise<unknown> {
  if (!(body instanceof Blob)) return body ? JSON.parse(String(body)) : undefined;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(body);
  });
}

export type TestServer = ReturnType<typeof startServer>;

function Location() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="location">{pathname + search}</output>
      <button type="button" data-testid="back" onClick={() => void navigate(-1)} />
    </>
  );
}

export function openApp(url = '/') {
  const view = render(
    <MemoryRouter initialEntries={[url]}>
      <App />
      <Location />
    </MemoryRouter>,
  );
  return { ...view, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) };
}

/** The ways back at the top of the page, in order. */
export const backLinks = () =>
  within(screen.getByRole('navigation', { name: 'Back' }))
    .getAllByRole('link')
    .map((link) => link.textContent);

/** Stands in for the browser's Back button. */
export const goBack = () => act(() => screen.getByTestId('back').click());

export const location = () => screen.getByTestId('location').textContent;

export async function findCard(name: string) {
  return within(await screen.findByRole('article', { name }));
}

/** The box of a game on the day page, by the names of its teams in order. */
export function findBox(away: string, home: string) {
  return screen.findByRole('link', { name: new RegExp(`^${away},.*vs ?${home},`) });
}

export async function passTime(ms: number) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}
