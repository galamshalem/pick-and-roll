import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { TradeNews } from '../api/types';
import { openApp, passTime, startServer, type TestServer } from '../test/harness';

let server: TestServer;
/** What was sent when the window was closed. */
let sent: unknown[];
beforeEach(() => {
  server = startServer();
  server.logIn();
  server.send({ method: 'GET', url: '/mock/trades/some' });
  sent = [];
  const answer = globalThis.fetch;
  vi.stubGlobal('fetch', (input: string, init: RequestInit) => {
    if (input.endsWith('/trades/news/close')) sent.push(JSON.parse(String(init.body)));
    return answer(input, init);
  });
});
afterEach(() => vi.useRealTimers());

const GET = 'GET /trades/news';
const CLOSE = 'POST /trades/news/close';
const MINUTES = 60_000;
const isOpen = () => screen.queryByRole('dialog', { name: 'Trade news' }) !== null;
const news = () => screen.findByRole('dialog', { name: 'Trade news' });
const cross = () => screen.getByRole('button', { name: 'Close' });
const trades = () => server.send({ method: 'GET', url: '/trades/news' }).body as TradeNews;
const answerWith = (body: () => object, close?: 'offline') => {
  server.intercept = (name) =>
    name === GET ? { status: 200, body: body() } : name === CLOSE ? close : undefined;
};
const comeBack = async () => {
  fireEvent(document, new Event('visibilitychange'));
  // First the answer, then the wait for a quiet moment.
  await passTime(1000);
  await passTime(1000);
};

describe('what it says', () => {
  const blocks = (trade: HTMLElement) =>
    within(trade)
      .getAllByRole('heading', { level: 4 })
      .map((title) => [
        title.querySelector('span:last-child')?.textContent,
        ...within(title.parentElement!)
          .getAllByRole('listitem')
          .map((row) => row.querySelector('p')?.textContent),
      ]);

  it('tells who gets whom, newest first, and nothing in it leads away', async () => {
    openApp();
    const dialog = await news();
    const [first, second, ...others] = within(dialog).getAllByRole('region');
    expect(others).toEqual([]);
    expect(first).toHaveAccessibleName('December 25, 2026');
    expect(blocks(first!)).toEqual([
      ['Golden State Warriors get', 'Dorian Wexler, F', 'Tobias Renn, G'],
      ['Miami Heat get', 'Malik Osterhaus, C'],
    ]);
    expect(first).toHaveTextContent('Draft picks were also part of this trade.');

    // Three teams: from whom isn't clear by itself. Nobody knows the position of one player.
    expect(second).toHaveAccessibleName('December 23, 2026');
    expect(blocks(second!).at(-1)).toEqual([
      'Portland Trail Blazers get',
      'Jory Blaine, G from Dallas Mavericks',
      'Caspian Holt from Chicago Bulls',
    ]);
    expect(second).toHaveTextContent('Draft picks and cash were also part of this trade.');
    expect(dialog).toHaveTextContent(/Found by comparing team rosters.*an hour late\.$/);
    expect(within(dialog).queryByRole('link')).not.toBeInTheDocument();
    expect(within(dialog).getAllByRole('button')).toEqual([cross()]);
  });

  it.each([
    [false, true, 'Cash was also part of this trade.'],
    [false, false, null],
  ])('mentions picks (%s) and cash (%s)', async (with_draft_picks, with_cash, text) => {
    const [trade] = trades().trades;
    answerWith(() => ({ trades: [{ ...trade, with_draft_picks, with_cash }] }));
    openApp();
    const dialog = await news();
    if (text) expect(dialog).toHaveTextContent(text);
    else expect(dialog).not.toHaveTextContent('also part');
  });

  it('shows initials for a picture that fails', async () => {
    openApp();
    const row = within(await news())
      .getByText('Tobias Renn')
      .closest('li')!;
    fireEvent.error(row.querySelector('img')!);
    expect(row).toHaveTextContent(/^TR/);
  });
});

describe('closing', () => {
  it('needs the X: no Escape, no press outside, no stray Enter or Space', async () => {
    const { user } = openApp();
    const dialog = await news();
    expect(within(dialog).getByRole('heading', { level: 2 })).toHaveFocus();
    expect(dialog).toHaveAttribute('closedby', 'none');
    await user.keyboard('{Enter} ');
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false);
    expect(fireEvent(dialog, new Event('cancel', { cancelable: true }))).toBe(false);
    fireEvent.mouseDown(dialog, { clientX: 5, clientY: 5, detail: 1 });
    fireEvent.click(dialog, { clientX: 5, clientY: 5, detail: 1 });
    expect(isOpen()).toBe(true);
    expect(sent).toEqual([]);

    await user.tab();
    expect(cross()).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(isOpen()).toBe(false);
    expect(sent).toEqual([
      {
        trades: [
          { id: 2, version: 1 },
          { id: 1, version: 1 },
        ],
      },
    ]);
    await passTime(6 * MINUTES);
    await passTime(2000);
    expect(isOpen()).toBe(false);
  });

  it('says nothing when the server does not hear of it, and waits for the next visit', async () => {
    server.intercept = (name) => (name === CLOSE ? 'offline' : undefined);
    const { user, unmount } = openApp();
    await news();
    await user.click(cross());
    await passTime(11 * MINUTES);
    await passTime(2000);
    expect(server.count(GET)).toBeGreaterThan(2);
    expect(isOpen()).toBe(false);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    unmount();
    openApp();
    await news();
  });

  it('does not count as closed when the browser did it', async () => {
    const { unmount } = openApp();
    ((await news()) as HTMLDialogElement).close();
    await waitFor(() => expect(isOpen()).toBe(false));
    await passTime(6 * MINUTES);
    await passTime(2000);
    expect(isOpen()).toBe(false);
    expect(sent).toEqual([]);
    unmount();
    openApp();
    await news();
  });

  it('keeps a trade that came meanwhile for the next answer', async () => {
    const [newest, older] = trades().trades;
    let body = { trades: [older] };
    answerWith(() => body);
    const { user } = openApp();
    await news();
    body = { trades: [newest, older] };
    await comeBack();
    expect(screen.queryByText('Dorian Wexler')).not.toBeInTheDocument();
    await user.click(cross());
    expect(sent).toEqual([{ trades: [{ id: 1, version: 1 }] }]);
    await passTime(5000);
    expect(isOpen()).toBe(false);
    await comeBack();
    expect(await news()).toHaveTextContent('Dorian Wexler');
    expect(within(await news()).getAllByRole('region')).toHaveLength(1);
  });

  it('shows a trade again when another player joined it', async () => {
    let trade = FAR;
    answerWith(() => ({ trades: [trade] }));
    const { user } = openApp();
    await news();
    await user.click(cross());
    await comeBack();
    expect(isOpen()).toBe(false);
    trade = { ...FAR, version: 2 };
    await comeBack();
    await user.click(cross());
    expect(sent).toEqual([
      { trades: [{ id: 77, version: 1 }] },
      { trades: [{ id: 77, version: 2 }] },
    ]);
  });

  it('gives the focus back, or to the page when that place is gone', async () => {
    server.send({ method: 'GET', url: '/mock/trades/none' });
    const { user } = openApp('/teams');
    const link = await screen.findByRole('link', { name: 'Leagues' });
    link.focus();
    server.send({ method: 'GET', url: '/mock/trades/some' });
    await comeBack();
    await user.click(cross());
    expect(link).toHaveFocus();

    server.send({ method: 'GET', url: '/mock/trades/none' });
    const team = (await screen.findAllByRole('link', { name: /^Place/ }))[0]!;
    team.focus();
    answerWith(() => ({ trades: [FAR] }));
    await comeBack();
    team.remove();
    await user.click(cross());
    expect(screen.getByRole('main')).toHaveFocus();
  });
});

const FAR: TradeNews['trades'][number] = {
  id: 77,
  version: 1,
  found_at: '2026-12-24T20:00:00Z',
  teams: [
    { id: '1', name: 'Atlanta Hawks', abbreviation: 'ATL', logo_url: '' },
    { id: '2', name: 'Boston Celtics', abbreviation: 'BOS', logo_url: '' },
  ],
  moves: [
    {
      player_id: '5',
      name: 'Ari Lund',
      photo_url: '',
      position: 'G',
      from_team_id: '1',
      to_team_id: '2',
    },
  ],
  with_draft_picks: false,
  with_cash: false,
};

describe('when it opens', () => {
  it('asks at the start and every 5 minutes, on any page', async () => {
    server.send({ method: 'GET', url: '/mock/trades/none' });
    openApp('/bot');
    await passTime(1000);
    await passTime(2000);
    expect(isOpen()).toBe(false);
    expect(server.count(GET)).toBe(1);
    server.send({ method: 'GET', url: '/mock/trades/some' });
    await passTime(5 * MINUTES);
    expect(server.count(GET)).toBe(2);
    await news();
  });

  it('waits while somebody types', async () => {
    server.send({ method: 'GET', url: '/mock/trades/none' });
    const { user } = openApp('/teams');
    await user.type(await screen.findByLabelText('Find a team'), 'ny');
    server.send({ method: 'GET', url: '/mock/trades/some' });
    await comeBack();
    expect(isOpen()).toBe(false);
    (document.activeElement as HTMLElement).blur();
    await passTime(1000);
    expect(isOpen()).toBe(true);
    expect(screen.getByLabelText('Find a team')).toHaveValue('ny');
  });

  it('waits for another window', async () => {
    server.send({ method: 'GET', url: '/mock/trades/none' });
    const { user } = openApp();
    const calendar = await screen.findByRole('button', { name: 'Choose a date' });
    await waitFor(() => expect(calendar).toBeEnabled());
    await user.click(calendar);
    server.send({ method: 'GET', url: '/mock/trades/some' });
    await comeBack();
    expect(isOpen()).toBe(false);
    await user.click(cross());
    await passTime(1000);
    expect(isOpen()).toBe(true);
  });

  it('waits while a pick is on its way', async () => {
    server.send({ method: 'GET', url: '/mock/trades/none' });
    const { user } = openApp('/games/t-scheduled');
    await user.click(await screen.findByRole('radio', { name: /Lakers/ }));
    server.send({ method: 'GET', url: '/mock/trades/some' });
    let answer = () => {};
    server.intercept = ((name: string) =>
      name.startsWith('GET')
        ? undefined
        : new Promise((resolve) => {
            answer = () => resolve(undefined);
          })) as unknown as TestServer['intercept'];
    await user.click(screen.getByRole('button', { name: /Lock in/ }));
    await comeBack();
    expect(isOpen()).toBe(false);
    answer();
    await passTime(1500);
    expect(isOpen()).toBe(true);
    expect(screen.getByText('You locked in Los Angeles Lakers')).toBeInTheDocument();
  });

  it.each([
    ['an older backend', { status: 404, body: { code: 'not_found', message: 'Not Found' } }],
    ['no connection', 'offline'],
    ['something else', 'html'],
    // The page's own requests notice that.
    ['an ended session', { status: 401, body: { code: 'unauthorized', message: 'Log in.' } }],
  ] as const)('is not there, and nothing else is, with %s', async (_name, answer) => {
    server.intercept = (name) => (name === GET ? answer : undefined);
    openApp();
    await screen.findByRole('list', { name: 'Games' });
    await passTime(1000);
    await passTime(2000);
    expect(isOpen()).toBe(false);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/out of date/)).not.toBeInTheDocument();
  });

  it('is not for people who are not logged in, and goes with the session', async () => {
    openApp('/teams');
    await news();
    server.api.expireSessions();
    // The page asks again when the tab is shown.
    await comeBack();
    await screen.findByRole('button', { name: 'Log in' });
    expect(isOpen()).toBe(false);
    const asked = server.count(GET);
    await passTime(6 * MINUTES);
    expect(server.count(GET)).toBe(asked);
  });

  it('never shows the next person what was for the one before', async () => {
    const { user } = openApp();
    await news();
    server.api.expireSessions();
    await comeBack();
    await user.type(await screen.findByLabelText('Email'), 'demo@example.com');
    answerWith(() => ({ trades: [] }));
    await user.type(screen.getByLabelText('Password'), 'demo-player{Enter}');
    await screen.findByRole('heading', { name: 'Vote' });
    await passTime(1000);
    await passTime(2000);
    expect(isOpen()).toBe(false);
  });
});
