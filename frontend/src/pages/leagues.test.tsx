import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { League, Standings } from '../api/types';
import {
  backLinks,
  findCard,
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

const HOOPS = '/leagues/1';
const NEW_LEAGUE = '/leagues/2';
const LONG_NAME = 'The Very Serious Office Championship of Winter 26!';
const refusal = (status: number, code: string) => ({ status, body: { code, message: 'Refused.' } });
const nameBox = () => screen.getByRole('textbox', { name: 'League name' });
const codeBox = () => screen.getByRole('textbox', { name: 'Code' });
const title = (name: string) => screen.findByRole('heading', { level: 1, name });
const standings = (url: string) =>
  server.send({ method: 'GET', url: `${url}/standings` }).body as Standings;
const rows = () =>
  within(screen.getByRole('table', { name: 'Table' }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...row.children].map((cell) => cell.textContent));

describe('my leagues', () => {
  it('opens from the navigation and lists each league with its people, newest first', async () => {
    const { user } = openApp('/');
    await user.click(await screen.findByRole('link', { name: 'Leagues' }));
    await title('Leagues');
    const list = within(await screen.findByRole('list', { name: 'My leagues' }));
    expect(list.getAllByRole('link').map((link) => link.textContent)).toEqual([
      `${LONG_NAME} 2 people`,
      'Friday night hoops 4 people',
    ]);
    expect(backLinks()).toEqual(['Vote']);
  });

  it('explains what a league is to somebody without one', async () => {
    server.signUp();
    openApp('/leagues');
    expect(
      await screen.findByRole('heading', { name: "You aren't in a league yet" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/A league is a table for you and your friends/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'My leagues' })).not.toBeInTheDocument();
  });

  it('keeps the forms when the list fails, and can try again', async () => {
    server.intercept = (name) => (name === 'GET /leagues' ? 'html' : undefined);
    const { user } = openApp('/leagues');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(nameBox()).toBeInTheDocument();
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'My leagues' })).toBeInTheDocument();
  });
});

describe('creating a league', () => {
  it('opens the new league with me, the bot and a code', async () => {
    server.signUp();
    const { user } = openApp('/leagues');
    await user.type(await screen.findByRole('textbox', { name: 'League name' }), '  Dunk club ');
    await user.click(screen.getByRole('button', { name: 'Create league' }));
    await title('Dunk club');
    expect(location()).toBe('/leagues/3');
    expect(screen.getByText('1 person and the Sixth Man')).toBeInTheDocument();
    expect(rows().map(([, name]) => name)).toEqual(['rookie You', 'Sixth Man']);
    expect(document.querySelector('code')?.textContent).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
  });

  it('checks the name first, counting an emoji as one character', async () => {
    const { user } = openApp('/leagues');
    await screen.findByRole('list', { name: 'My leagues' });
    await user.type(nameBox(), '   ');
    await user.click(screen.getByRole('button', { name: 'Create league' }));
    expect(nameBox()).toHaveAccessibleDescription('Give the league a name.');
    expect(nameBox()).toHaveFocus();

    fireEvent.change(nameBox(), { target: { value: '🏀'.repeat(51) } });
    await user.click(screen.getByRole('button', { name: 'Create league' }));
    expect(nameBox()).toHaveAccessibleDescription('Use at most 50 characters.');
    expect(server.count('POST /leagues')).toBe(0);

    fireEvent.change(nameBox(), { target: { value: '🏀'.repeat(50) } });
    await user.click(screen.getByRole('button', { name: 'Create league' }));
    await title('🏀'.repeat(50));
  });

  it('says that 20 leagues is the most, and sends only once', async () => {
    let answer: (response: { status: number; body: unknown }) => void = () => {};
    server.intercept = (name) =>
      name === 'POST /leagues' ? new Promise((resolve) => (answer = resolve)) : undefined;
    const { user } = openApp('/leagues');
    await screen.findByRole('list', { name: 'My leagues' });
    await user.type(nameBox(), 'One more');
    await user.click(screen.getByRole('button', { name: 'Create league' }));
    await user.click(screen.getByRole('button', { name: 'Creating…' }));
    expect(server.count('POST /leagues')).toBe(1);
    answer(refusal(409, 'too_many_leagues'));
    expect(await screen.findByRole('alert')).toHaveTextContent('You are in 20 leagues already');
    expect(nameBox()).toHaveValue('One more');
  });
});

describe('joining a league', () => {
  const join = async (code: string) => {
    const { user } = openApp('/leagues');
    await user.type(await screen.findByRole('textbox', { name: 'Code' }), code);
    await user.click(screen.getByRole('button', { name: 'Join league' }));
  };

  it('opens the league, however the code is typed', async () => {
    server.signUp();
    await join(' frda-y hps');
    await title('Friday night hoops');
    expect(screen.getByText('5 people and the Sixth Man')).toBeInTheDocument();
    expect(rows().some(([, name]) => name === 'rookie You')).toBe(true);
  });

  it('says at the box that no league has the code', async () => {
    await join('WRQNGCDE');
    await waitFor(() =>
      expect(codeBox()).toHaveAccessibleDescription(
        'No league has this code. Check it with your friend.',
      ),
    );
    expect(codeBox()).toHaveFocus();
    expect(codeBox()).toHaveValue('WRQNGCDE');
    expect(location()).toBe('/leagues');
  });

  it('wants a code before it asks the server', async () => {
    const { user } = openApp('/leagues');
    await user.click(await screen.findByRole('button', { name: 'Join league' }));
    expect(codeBox()).toHaveAccessibleDescription('Enter the code a friend sent you.');
    expect(server.count('POST /leagues/join')).toBe(0);
  });

  it('says that a league is full', async () => {
    await join('PACKED22');
    expect(await screen.findByRole('alert')).toHaveTextContent('This league is full.');
  });

  it('says that 20 leagues is the most', async () => {
    server.intercept = (name) =>
      name === 'POST /leagues/join' ? refusal(409, 'too_many_leagues') : undefined;
    await join('FRDAYHPS');
    expect(await screen.findByRole('alert')).toHaveTextContent('You are in 20 leagues already');
  });
});

describe('a league', () => {
  it('shows the table as the server sends it, with me and the bot marked', async () => {
    openApp(HOOPS);
    await title('Friday night hoops');
    const table = screen.getByRole('table', { name: 'Table' });
    const headers = within(table).getAllByRole('columnheader');
    expect(headers.map((header) => header.textContent)).toEqual([
      '#Place',
      'Name',
      'Points',
      'Picks',
      'Correct',
    ]);
    const expected = standings(HOOPS).rows.map(({ rank, username, is_me, record }) => [
      `${rank}`,
      is_me ? `${username} You` : username,
      `${record.points}`,
      `${record.correct + record.wrong}`,
      `${Math.round(record.accuracy! * 100)}%`,
    ]);
    expect(expected).toHaveLength(5);
    expect(rows()).toEqual(expected);
    expect(within(table).getByRole('row', { name: /demo You/ })).toHaveClass('row-me');
    expect(within(table).getByRole('row', { name: /Sixth Man/ })).toHaveClass('row-bot');
    expect(screen.getByText(/^Ranked by points\./)).toHaveTextContent(
      /Only games that start after the league was created \(.+\) count\. Picks are those of finished games\./,
    );
    expect(screen.queryByText(/No game has counted yet/)).not.toBeInTheDocument();
  });

  it('shows shared places, and a dash instead of 0% without finished picks', async () => {
    const body = standings(HOOPS);
    body.rows[1] = { ...body.rows[1]!, rank: 1 };
    const none = { correct: 0, wrong: 0, points: 0, accuracy: null };
    body.rows[4] = { ...body.rows[4]!, record: none };
    body.rows[3]!.record = { correct: 0, wrong: 2, points: 0, accuracy: 0 };
    server.intercept = (name) => (name.endsWith('/standings') ? { status: 200, body } : undefined);
    openApp(HOOPS);
    await title('Friday night hoops');
    expect(rows().map(([place]) => place)).toEqual(['1', '1', '3', '4', '5']);
    expect(rows()[3]!.slice(2)).toEqual(['0', '2', '0%']);
    expect(rows()[4]!.slice(2)).toEqual(['0', '0', '–No finished picks']);
  });

  it('explains a table without results', async () => {
    openApp(NEW_LEAGUE);
    await title(LONG_NAME);
    expect(screen.getByText(/No game has counted yet/)).toBeInTheDocument();
    expect(rows()).toHaveLength(3);
  });

  it('copies the code, and helps by hand when the clipboard is refused', async () => {
    const { user } = openApp(HOOPS);
    await title('Friday night hoops');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenCalledWith('FRDAYHPS');
    expect(await screen.findByText(/^Copied\./)).toHaveAttribute('role', 'status');

    writeText.mockRejectedValue(new DOMException('No', 'NotAllowedError'));
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await screen.findByText(/didn't allow copying/)).toBeInTheDocument();
    expect(window.getSelection()?.toString()).toBe('FRDAYHPS');
  });

  it('has one arrow, back to the same row of my leagues', async () => {
    const { user } = openApp('/leagues');
    await user.click(await screen.findByRole('link', { name: /^Friday night hoops/ }));
    await title('Friday night hoops');
    expect(backLinks()).toEqual(['Back to Leagues']);
    await user.click(screen.getByRole('link', { name: 'Back to Leagues' }));
    const row = () => screen.findByRole('link', { name: /^Friday night hoops/ });
    await waitFor(async () => expect(await row()).toHaveFocus());

    await user.click(await row());
    await title('Friday night hoops');
    goBack();
    await waitFor(async () => expect(await row()).toHaveFocus());
  });

  it('loads the table again when the tab is shown, and keeps the old one offline', async () => {
    openApp(HOOPS);
    await title('Friday night hoops');
    const body = standings(HOOPS);
    body.rows[0]!.record.points = 987;
    server.intercept = (name) => (name.endsWith('/standings') ? { status: 200, body } : undefined);
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText('987')).toBeInTheDocument();
    server.intercept = () => 'offline';
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText(/This table may be out of date/)).toBeInTheDocument();
    expect(screen.getByText('987')).toBeInTheDocument();
  });

  it.each(['/leagues/99', '/leagues/abc'])('has nothing to show at %s', async (url) => {
    openApp(url);
    await title("We can't show this league");
    expect(backLinks()).toEqual(['Back to Leagues']);
  });
});

describe("friends' picks", () => {
  const BULLS_BUCKS = '/games/t-live'; // Nobody else picked it.
  const FINAL = '/games/t-correct';
  const leagueRequests = () => server.requests.filter((name) => name.includes('/leagues'));
  const picksOf = (league: number, game: string, body: unknown) => (name: string) =>
    name === `GET /leagues/${league}/games/${game}/picks` ? { status: 200, body } : undefined;
  const team = (name: string) =>
    within(screen.getByRole('list', { name }))
      .getAllByRole('listitem')
      .map((item) => item.textContent);

  it('are grouped by team, each friend once and without me', async () => {
    const first = picksOf(1, 't-correct', [
      { username: 'BuzzerBeater_Tamir99', side: 'home' },
      { username: 'dana_k', side: 'away' },
      { username: 'demo', side: 'away' },
      { username: 'omer', side: 'home' },
    ]);
    const second = picksOf(2, 't-correct', [
      { username: 'BuzzerBeater_Tamir99', side: 'home' },
      { username: 'demo', side: 'away' },
    ]);
    server.intercept = (name) => first(name) ?? second(name);
    openApp(FINAL);
    await screen.findByRole('region', { name: "Friends' picks" });
    expect(team('Detroit Pistons')).toEqual(['dana_k']);
    expect(team('Indiana Pacers')).toEqual(['BuzzerBeater_Tamir99', 'omer']);
  });

  it.each(['t-scheduled', 't-due', 't-postponed', 't-cancelled'])(
    'are never asked for on %s',
    async (id) => {
      openApp(`/games/${id}`);
      await screen.findByRole('article');
      expect(screen.queryByRole('region', { name: "Friends' picks" })).not.toBeInTheDocument();
      expect(leagueRequests()).toEqual([]);
    },
  );

  it('say in one line that nobody else picked', async () => {
    openApp(BULLS_BUCKS);
    expect(
      await screen.findByText('Nobody else in your leagues picked this game.'),
    ).toBeInTheDocument();
  });

  it('are left out for somebody without a league', async () => {
    server.signUp();
    openApp(FINAL);
    await screen.findByRole('article');
    await waitFor(() => expect(leagueRequests()).toEqual(['GET /leagues']));
    expect(screen.queryByRole('region', { name: "Friends' picks" })).not.toBeInTheDocument();
  });

  it.each(['GET /leagues', 'GET /leagues/2/games/t-correct/picks'])(
    'leave the rest of the page alone when %s fails, and can try again',
    async (failing) => {
      server.intercept = (name) => (name === failing ? 'html' : undefined);
      const { user } = openApp(FINAL);
      const card = await findCard('Detroit Pistons at Indiana Pacers');
      const friends = within(await screen.findByRole('region', { name: "Friends' picks" }));
      expect(friends.getByRole('alert')).toHaveTextContent("We couldn't load them.");
      expect(card.getByText('Winner')).toBeInTheDocument();
      server.intercept = null;
      await user.click(friends.getByRole('button', { name: 'Try again' }));
      await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
      expect(screen.getByRole('region', { name: "Friends' picks" })).toBeInTheDocument();
    },
  );
});

it('gives every league of the mock its own valid code', () => {
  const codes = Array.from({ length: 15 }, (_, n) => {
    const body = { name: `League ${n}` };
    return (server.send({ method: 'POST', url: '/leagues', body }).body as League).invite_code;
  });
  expect(new Set(codes).size).toBe(15);
  for (const code of codes) expect(code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
});
