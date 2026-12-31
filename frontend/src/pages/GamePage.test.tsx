import { act, screen, waitFor, within } from '@testing-library/react';
import { DEMO_USER, type MockResponse } from '../../mock/api';
import type { Game } from '../api/types';
import {
  BUSY,
  backLinks,
  findCard,
  goBack,
  location,
  openApp,
  passTime,
  startServer,
  type TestServer,
} from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
  server.logIn();
});
afterEach(() => vi.useRealTimers());

const LAKERS_WARRIORS = 'Los Angeles Lakers at Golden State Warriors';
const MAVERICKS_THUNDER = 'Dallas Mavericks at Oklahoma City Thunder';
const NETS_MAGIC = 'Brooklyn Nets at Orlando Magic';

describe('the page of a game', () => {
  it('has a title, the tip-off time and the way back to its day', async () => {
    openApp('/games/n-1');
    const title = 'Boston Celtics at Philadelphia 76ers';
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe(`${title} | Pick & Roll`));
    // Opened directly, so the way back comes from the game's own date.
    expect(await screen.findByRole('link', { name: 'Back to Fri, Dec 25' })).toHaveAttribute(
      'href',
      '/?date=2026-12-25#game-n-1',
    );
    expect(backLinks()).toEqual(['Back to Fri, Dec 25']);
    expect((await findCard(title)).getByText(/^Sat, Dec 26, (2:00 AM|02:00)$/)).toBeVisible();
  });

  it("offers Vote once for one of tonight's games, however it was opened", async () => {
    openApp('/games/t-scheduled');
    await findCard(LAKERS_WARRIORS);
    await waitFor(() => expect(server.requests).toContain('GET /games'));
    await passTime(100);
    expect(backLinks()).toEqual(['Vote']);
    expect(screen.getByRole('link', { name: 'Back to Vote' })).toHaveAttribute(
      'href',
      '/#game-t-scheduled',
    );
  });

  it('names a game on a neutral court without a home team', async () => {
    openApp('/games/t-neutral');
    expect(
      await screen.findByRole('heading', { name: 'San Antonio Spurs vs Phoenix Suns' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Played on a neutral court.')).toBeInTheDocument();
  });

  it('explains an unknown game', async () => {
    openApp('/games/nope');
    expect(await screen.findByRole('heading', { name: "We don't know that game" })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Back to Vote' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('can retry a failure, and never shows the response body', async () => {
    server.intercept = (name) => (name.startsWith('GET /games/') ? 'html' : undefined);
    const { user } = openApp('/games/t-scheduled');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong on the server',
    );
    expect(document.body).not.toHaveTextContent('secret');
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await findCard(LAKERS_WARRIORS);
  });

  it('opens from a direct link after logging in', async () => {
    server.api.expireSessions();
    const { user } = openApp('/games/t-scheduled');
    await user.type(await screen.findByLabelText('Email'), DEMO_USER.email);
    await user.type(screen.getByLabelText('Password'), DEMO_USER.password);
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    await findCard(LAKERS_WARRIORS);
    expect(location()).toBe('/games/t-scheduled');
  });

  it("shows the bot's pick once the game is live", async () => {
    openApp('/games/t-live');
    const live = await findCard('Chicago Bulls at Milwaukee Bucks');
    expect(live.getByText('Live')).toBeInTheDocument();
    expect(live.getByText(/You didn't pick this game, and it has started/)).toBeInTheDocument();
    expect(live.getByRole('region', { name: "The Sixth Man's pick" })).toHaveTextContent(
      'The Sixth Man picks Milwaukee Bucks58%',
    );
  });

  it.each([
    ['t-postponed', ['Postponed', 'Picks are closed.', 'This game has been postponed']],
    ['t-cancelled', ['Cancelled', 'Picks are closed.', 'This game was cancelled']],
    ['t-due', ['Tip-off', 'Picks are closed.', "You didn't pick this game in time."]],
    ['y-correct', ['Correct', '+10 points']],
    ['y-upset', ['+15 points', 'Correct pick +10', 'Upset bonus +5', 'The Sixth Man was wrong.']],
    ['y-heat', ['Heat Check +2 · 3 in a row']],
    ['y-wrong', ['Wrong', '0 points']],
    ['y-no-forecast', ['had no forecast for this game']],
    ['y-postponed', ['Your pick stands']],
    ['y-cancelled', ['Void']],
  ])('shows the outcome of %s as the server gave it', async (id, texts) => {
    openApp(`/games/${id}`);
    const card = await screen.findByRole('article');
    for (const text of texts) expect(card).toHaveTextContent(text);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
  });
});

describe('the labels beside the teams', () => {
  const labels = () =>
    [...document.querySelectorAll('.team, .team-choice')].map((team) =>
      [...team.querySelectorAll('.label')].map((label) => label.textContent),
    );

  it.each([
    ['y-correct', [[], ['Winner', 'Your pick', 'Sixth Man']]],
    ['y-upset', [['Winner', 'Your pick'], ['Sixth Man']]],
    ['t-live-picked', [['Your pick'], ['Sixth Man']]],
    ['t-live', [[], ['Sixth Man']]],
    ['t-picked', [['Your pick', 'Sixth Man'], []]],
    ['t-postponed', [[], []]],
    ['t-due', [[], ['Sixth Man']]],
  ])('says who picked whom on %s', async (id, expected) => {
    openApp(`/games/${id}`);
    await screen.findByRole('article');
    expect(labels()).toEqual(expected);
  });

  it('says "Selected" until the pick is locked', async () => {
    const { user } = openApp('/games/t-scheduled');
    await user.click(await screen.findByRole('radio', { name: /Lakers/ }));
    expect(labels()).toEqual([['Selected'], []]);
    await user.click(screen.getByRole('button', { name: /Lock in/ }));
    await screen.findByText('You locked in Los Angeles Lakers');
    expect(labels()).toEqual([['Your pick'], ['Sixth Man']]);
  });
});

describe('locking a pick', () => {
  it('needs a team first, then locks it and reveals the bot', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    expect(card.getByRole('button', { name: 'Lock in' })).toBeDisabled();
    expect(card.queryByRole('region')).not.toBeInTheDocument();

    await user.click(card.getByRole('radio', { name: /Los Angeles Lakers/ }));
    expect(card.getByText(/Lock in is final/)).toBeInTheDocument();
    expect(server.game('t-scheduled').pick).toBeNull();

    await user.click(card.getByRole('button', { name: 'Lock in Los Angeles Lakers' }));
    const verdict = await card.findByText('You locked in Los Angeles Lakers');
    expect(server.game('t-scheduled').pick?.side).toBe('away');
    expect(card.queryByRole('radio')).not.toBeInTheDocument();
    expect(card.getByRole('list', { name: 'Reasons' })).toHaveTextContent(
      'have a higher Sixth Man rating.',
    );
    expect(card.getByText('You are going against the Sixth Man.')).toBeInTheDocument();
    // The button is gone, so focus moves to the result.
    expect(verdict.closest('[tabindex="-1"]')).toHaveFocus();
  });

  it('works with the keyboard', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    act(() => card.getByRole('radio', { name: /Lakers/ }).focus());
    await user.keyboard('{ArrowRight}');
    expect(card.getByRole('radio', { name: /Warriors/ })).toBeChecked();
    await user.tab();
    expect(screen.getByRole('link', { name: /injuries, Golden State/ })).toHaveFocus();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(await card.findByText('You locked in Golden State Warriors')).toBeInTheDocument();
  });

  it('sends one request while saving', async () => {
    let answer = (_: MockResponse) => {};
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    server.intercept = (name) =>
      name.endsWith('/pick') ? new Promise((resolve) => (answer = resolve)) : undefined;
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    const button = card.getByRole('button', { name: 'Locking in…' });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(server.count('POST /games/t-scheduled/pick')).toBe(1);
    await act(async () =>
      answer(
        server.send({ method: 'POST', url: '/games/t-scheduled/pick', body: { side: 'away' } }),
      ),
    );
    expect(await card.findByText('You locked in Los Angeles Lakers')).toBeInTheDocument();
  });

  it('says when the bot will pick, and only calls the forecast missing once the game is on', async () => {
    const { user } = openApp('/games/t-no-forecast');
    const card = await findCard('Portland Trail Blazers at Denver Nuggets');
    await user.click(card.getByRole('radio', { name: /Denver/ }));
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    expect(await card.findByText(/picks on game day. Its pick will appear here/)).toBeVisible();

    await passTime(121 * 60_000);
    expect(card.getByText('Live')).toBeInTheDocument();
    expect(card.getByText('The Sixth Man had no forecast for this game.')).toBeInTheDocument();
  });

  it('explains a postponed game that the bot had not picked', async () => {
    const postponed = { ...server.game('y-postponed'), bot: null };
    server.intercept = (name) =>
      name === 'GET /games/y-postponed' ? { status: 200, body: postponed } : undefined;
    openApp('/games/y-postponed');
    const card = await findCard('Miami Heat at Milwaukee Bucks');
    expect(card.getByText(/This game needs a new date first/)).toBeInTheDocument();
  });

  it('reminds the user of injuries only while there is a pick to make', async () => {
    const hint = "The Sixth Man can't see injuries.";
    for (const id of ['t-live', 't-final', 't-postponed']) {
      const { unmount } = openApp(`/games/${id}`);
      await screen.findByRole('article');
      expect(screen.queryByText(hint)).not.toBeInTheDocument();
      unmount();
    }
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    expect(card.getByText(hint)).toBeInTheDocument();
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    await card.findByText('You locked in Los Angeles Lakers');
    expect(card.queryByText(hint)).not.toBeInTheDocument();
  });

  it('shows the first pick when another tab already locked one', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    server.send({ method: 'POST', url: '/games/t-scheduled/pick', body: { side: 'home' } });

    await user.click(card.getByRole('button', { name: /Lock in/ }));
    expect(await card.findByRole('alert')).toHaveTextContent('The first one counts');
    expect(card.getByText('You locked in Golden State Warriors')).toBeInTheDocument();
  });

  it('explains a game that closed before the pick arrived', async () => {
    const { user } = openApp('/games/t-soon');
    const card = await findCard('Dallas Mavericks at Oklahoma City Thunder');
    await user.click(card.getByRole('radio', { name: /Dallas/ }));
    // Past tip-off, before the page has refreshed itself.
    vi.setSystemTime(Date.now() + 2.5 * 60_000);
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    expect(await card.findByRole('alert')).toHaveTextContent(
      "Picks closed before your pick arrived, so it wasn't saved.",
    );
    expect(card.getByText('Live')).toBeInTheDocument();
    expect(card.queryByRole('radio')).not.toBeInTheDocument();
  });

  it('finds out whether the pick was saved when the answer is lost', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    server.intercept = (name) => {
      if (!name.endsWith('/pick')) return undefined;
      server.send({ method: 'POST', url: '/games/t-scheduled/pick', body: { side: 'away' } });
      return 'offline';
    };
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    expect(await card.findByText('You locked in Los Angeles Lakers')).toBeInTheDocument();
    expect(card.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says that the server was too busy for the pick, and lets it be tried again', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    server.intercept = (name) => (name.endsWith('/pick') ? BUSY : undefined);
    const before = server.count('GET /games/t-scheduled');
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    expect(await card.findByRole('alert')).toHaveTextContent(
      "Your pick wasn't saved. We're very busy. Try again in a moment.",
    );
    expect(server.count('GET /games/t-scheduled')).toBe(before + 1);

    server.intercept = null;
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    expect(await card.findByText('You locked in Los Angeles Lakers')).toBeInTheDocument();
  });

  it('does not blame the connection when the server is too busy for the game as well', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    server.intercept = () => BUSY;
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    const alert = await card.findByRole('alert');
    expect(alert).toHaveTextContent(
      "We're very busy. Try again in a moment. We don't know if your pick was saved, so check the game before you go on.",
    );
    expect(card.getByRole('button', { name: 'Check the game' })).toBeEnabled();
  });

  it('says it is unsure when the server stays away, and can check again', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    server.intercept = () => 'offline';
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    expect(await card.findByRole('alert')).toHaveTextContent(
      "we don't know if your pick was saved",
    );

    server.intercept = null;
    await user.click(card.getByRole('button', { name: 'Check the game' }));
    await waitFor(() => expect(card.queryByRole('alert')).not.toBeInTheDocument());
    expect(card.getByRole('radio', { name: /Lakers/ })).toBeChecked();
  });
});

describe('refreshing', () => {
  it('follows a picked game from tip-off to the final', async () => {
    const { user } = openApp('/games/t-soon');
    const card = await findCard('Dallas Mavericks at Oklahoma City Thunder');
    await user.click(card.getByRole('radio', { name: /Dallas/ }));
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    await card.findByText('You locked in Dallas Mavericks');

    await passTime(2.5 * 60_000);
    expect(card.getByText('Live')).toBeInTheDocument();
    await passTime(3 * 60_000);
    expect(card.getByText('Final')).toBeInTheDocument();
    expect(card.getByText('+15 points')).toBeInTheDocument();
    // A finished game is quiet.
    const before = server.count('GET /games/t-soon');
    await passTime(10 * 60_000);
    expect(server.count('GET /games/t-soon')).toBe(before);
  });

  it('keeps an unlocked choice while refreshing and when visiting other pages', async () => {
    // The server has the last word: open, although this clock says that tip-off has passed.
    const open = { ...server.game('t-due'), picks_open: true, bot: null };
    server.intercept = (name) =>
      name === 'GET /games/t-due' ? { status: 200, body: open } : undefined;
    const { user } = openApp('/games/t-due');
    const card = await findCard(NETS_MAGIC);
    await user.click(card.getByRole('radio', { name: /Brooklyn/ }));
    const before = server.count('GET /games/t-due');
    await passTime(31_000);
    expect(server.count('GET /games/t-due')).toBe(before + 1);
    expect(card.getByRole('radio', { name: /Brooklyn/ })).toBeChecked();

    await user.click(screen.getByRole('link', { name: 'My picks' }));
    await screen.findByRole('heading', { name: 'My picks' });
    goBack();
    expect(await screen.findByRole('radio', { name: /Brooklyn/ })).toBeChecked();
    expect(server.game('t-due').pick).toBeNull();
  });

  it('keeps the last good version when the server is away at tip-off', async () => {
    openApp('/games/t-soon');
    const card = await findCard(MAVERICKS_THUNDER);
    server.intercept = (name) => (name.startsWith('GET /games') ? 'offline' : undefined);
    await passTime(2.5 * 60_000);
    expect(card.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByText(/This game may be out of date/)).toBeInTheDocument();
  });

  it("shows the bot's pick when it arrives, and then goes quiet", async () => {
    openApp('/games/n-waiting');
    const card = await findCard('Minnesota Timberwolves at Oklahoma City Thunder');
    expect(card.getByText(/picks on game day/)).toBeInTheDocument();
    await passTime(2 * 60_000);
    expect(card.getByRole('region', { name: "The Sixth Man's pick" })).toHaveTextContent(
      'picks Oklahoma City Thunder62%',
    );
    const before = server.count('GET /games/n-waiting');
    await passTime(10 * 60_000);
    expect(server.count('GET /games/n-waiting')).toBe(before);
  });

  it('does not let an older refresh undo a pick', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    const old = server.send({ method: 'GET', url: '/games/t-scheduled' });
    let answerLate = (_: MockResponse) => {};
    server.intercept = (name) =>
      name === 'GET /games/t-scheduled'
        ? new Promise((resolve) => (answerLate = resolve))
        : undefined;
    // Coming back to the tab starts a refresh, which is still on its way when the pick is saved.
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    await card.findByText('You locked in Los Angeles Lakers');
    await act(async () => answerLate(old));
    expect(card.getByText('You locked in Los Angeles Lakers')).toBeInTheDocument();
  });
});

describe('a game that tipped off once and is still to be played', () => {
  const PENDING = {
    side: 'home',
    locked_at: '2026-12-24T12:00:00Z',
    result: 'pending',
    points: null,
    streak: null,
    points_after: null,
  } as const;
  const openWith = async (id: string, changes: Partial<Game> = {}) => {
    const body = { ...server.game(id), ...changes };
    server.intercept = (name) => (name === `GET /games/${id}` ? { status: 200, body } : undefined);
    openApp(`/games/${id}`);
    return screen.findByRole('article');
  };
  const expectClosed = (card: HTMLElement) => {
    expect(within(card).queryByRole('radio')).not.toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Lock in/ })).not.toBeInTheDocument();
    expect(card).not.toHaveTextContent(/You can pick it|on game day|new date|has passed/);
  };

  it.each([
    ['t-delayed', 'Picks closed when this game first tipped off.', 'Sacramento Kings55%'],
    [
      't-stopped',
      'This game has been postponed. Picks closed when it first tipped off.',
      'LA Clippers55%',
    ],
  ])('takes no pick any more, and shows the bot: %s', async (id, text, bot) => {
    const card = await openWith(id);
    expectClosed(card);
    expect(card).toHaveTextContent(`Picks are closed.${text}`);
    expect(within(card).getByRole('region', { name: "The Sixth Man's pick" })).toHaveTextContent(
      `The Sixth Man picks ${bot}`,
    );
  });

  it.each([
    ['t-delayed', 'Sacramento Kings'],
    ['t-stopped', 'New Orleans Pelicans'],
  ])('keeps my pick: %s', async (id, team) => {
    const card = await openWith(id, { pick: PENDING });
    expectClosed(card);
    expect(card).toHaveTextContent(`You locked in ${team}`);
    expect(card).toHaveTextContent('Your pick stands and will be scored when the game is played.');
  });

  it.each([
    ['t-delayed', null],
    ['t-delayed', PENDING],
    ['t-stopped', null],
    ['t-stopped', PENDING],
  ])('says that the bot made no pick: %s, %o', async (id, pick) => {
    const card = await openWith(id, { bot: null, pick });
    expectClosed(card);
    expect(card).toHaveTextContent('The Sixth Man made no pick for this game.');
  });

  it('is quiet until its new tip-off, and then asks the server', async () => {
    openApp('/games/t-delayed');
    await screen.findByRole('article');
    const count = () => server.count('GET /games/t-delayed');
    const before = count();
    await passTime(60 * 60_000);
    expect(count()).toBe(before);
    await passTime(141 * 60_000);
    expect(count()).toBeGreaterThan(before);
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('does not say that its new tip-off has passed in the minutes before it', async () => {
    const tipoff_at = new Date(Date.now() + 3 * 60_000).toISOString();
    const card = await openWith('t-delayed', { tipoff_at });
    expectClosed(card);
    expect(card).toHaveTextContent("Picks are closed.You didn't pick this game in time.");
  });

  it('is not opened by an older answer that leaves out whether picks are open', async () => {
    expectClosed(await openWith('t-delayed', { picks_open: undefined }));
  });
});

describe('when picks close', () => {
  /**
   * t-soon, with tip-off after 100 seconds: between two of the slow refreshes, which come every 30.
   * From then on the server gives these changes.
   */
  function atTipoff(changes: Partial<Game>) {
    const tipoff = Date.now() + 100_000;
    const game = { ...server.game('t-soon'), tipoff_at: new Date(tipoff).toISOString() };
    server.intercept = (name) =>
      name === 'GET /games/t-soon'
        ? { status: 200, body: Date.now() < tipoff ? game : { ...game, ...changes } }
        : undefined;
  }

  it('asks the server at tip-off and closes by itself, keeping the keyboard on the card', async () => {
    atTipoff({ picks_open: false });
    const { user } = openApp('/games/t-soon');
    const card = await findCard(MAVERICKS_THUNDER);
    await user.click(card.getByRole('radio', { name: /Dallas/ }));
    expect(card.getByText('Selected')).toBeInTheDocument();
    const before = server.count('GET /games/t-soon');
    await passTime(101_000);

    expect(server.count('GET /games/t-soon')).toBe(before + 1);
    const closed = card.getByText('Picks are closed.');
    expect(card.getByText("You didn't pick this game in time.")).toBeInTheDocument();
    expect(card.queryByRole('radio')).not.toBeInTheDocument();
    expect(card.queryByRole('button', { name: /Lock in/ })).not.toBeInTheDocument();
    expect(card.queryByText('Selected')).not.toBeInTheDocument();
    expect(closed.closest('[tabindex="-1"]')).toHaveFocus();
    expect(card.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('leaves the focus alone when it was somewhere else', async () => {
    atTipoff({ picks_open: false });
    openApp('/games/t-soon');
    const card = await findCard(MAVERICKS_THUNDER);
    const link = screen.getByRole('link', { name: 'My picks' });
    act(() => link.focus());
    await passTime(101_000);
    expect(card.getByText('Picks are closed.')).toBeInTheDocument();
    expect(link).toHaveFocus();
  });

  it('believes a server that is still open, and does not keep asking', async () => {
    atTipoff({ picks_open: true });
    openApp('/games/t-soon');
    const card = await findCard(MAVERICKS_THUNDER);
    const before = server.count('GET /games/t-soon');
    await passTime(101_000);
    expect(server.count('GET /games/t-soon')).toBe(before + 1);
    await passTime(10_000);
    expect(server.count('GET /games/t-soon')).toBe(before + 1);
    // Only the slow refresh goes on.
    await passTime(50_000);
    expect(server.count('GET /games/t-soon')).toBe(before + 3);
    expect(card.getAllByRole('radio')).toHaveLength(2);
  });

  it.each([
    ['the answer of a server that says so', false],
    ['the refusal of an older one', undefined],
  ])('closes after %s', async (_name, picks_open) => {
    // Still open on the page, and by this clock.
    const game = { ...server.game('t-scheduled') };
    let isClosed = false;
    server.intercept = (name) => {
      if (name === 'GET /games/t-scheduled') {
        return { status: 200, body: { ...game, picks_open: isClosed ? picks_open : true } };
      }
      if (!name.endsWith('/pick')) return undefined;
      isClosed = true;
      return { status: 409, body: { code: 'game_locked', message: 'Locked.' } };
    };
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    await user.click(card.getByRole('button', { name: /Lock in/ }));

    expect(await card.findByRole('alert')).toHaveTextContent(
      "Picks closed before your pick arrived, so it wasn't saved.",
    );
    expect(card.queryByRole('radio')).not.toBeInTheDocument();
    expect(card.queryByRole('button', { name: /Lock in/ })).not.toBeInTheDocument();
    expect(card.getByText('Picks are closed.').closest('[tabindex="-1"]')).toHaveFocus();
  });

  it('closes after a refusal even if the game cannot be loaded again', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    server.intercept = (name) =>
      name.endsWith('/pick')
        ? { status: 409, body: { code: 'game_locked', message: 'Locked.' } }
        : 'offline';
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    expect(await card.findByRole('alert')).toHaveTextContent(/it wasn't saved.*couldn't load/);
    expect(card.getByText('Picks are closed.')).toBeInTheDocument();
    expect(card.queryByRole('radio')).not.toBeInTheDocument();
  });

  it.each([
    ['t-scheduled', LAKERS_WARRIORS, 2],
    ['t-due', NETS_MAGIC, 0],
  ])('goes by status and time when an older server does not say: %s', async (id, title, radios) => {
    const game = { ...server.game(id), picks_open: undefined };
    server.intercept = (name) =>
      name === `GET /games/${id}` ? { status: 200, body: game } : undefined;
    openApp(`/games/${id}`);
    const card = await findCard(title);
    expect(card.queryAllByRole('radio')).toHaveLength(radios);
    expect(card.queryAllByText('Picks are closed.')).toHaveLength(radios === 0 ? 1 : 0);
  });
});
