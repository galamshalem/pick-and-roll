import { act, screen, waitFor } from '@testing-library/react';
import { DEMO_USER, type MockResponse } from '../../mock/api';
import {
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
    expect(backLinks()).toEqual(['Back to Fri, Dec 25', 'Tonight']);
    expect((await findCard(title)).getByText(/^Sat, Dec 26, (2:00 AM|02:00)$/)).toBeVisible();
  });

  it("offers Tonight once for one of tonight's games, however it was opened", async () => {
    openApp('/games/t-scheduled');
    await findCard(LAKERS_WARRIORS);
    await waitFor(() => expect(server.requests).toContain('GET /games'));
    await passTime(100);
    expect(backLinks()).toEqual(['Tonight']);
    expect(screen.getByRole('link', { name: 'Back to Tonight' })).toHaveAttribute(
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
    expect(screen.getByRole('link', { name: 'Back to Tonight' })).toHaveAttribute('href', '/');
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
    ['t-postponed', ['Postponed', 'This game has been moved']],
    ['y-correct', ['Correct', '+10 points']],
    ['y-upset', ['+15 points', 'Correct pick +10', 'Upset bonus +5', 'The Sixth Man was wrong.']],
    ['y-heat', ['Heat Check +2']],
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
    expect(card.getByRole('list', { name: 'Reasons' })).toHaveTextContent('higher rating');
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
    expect(await card.findByRole('alert')).toHaveTextContent("your pick wasn't saved");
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
    const { user } = openApp('/games/t-due');
    const card = await findCard('Brooklyn Nets at Orlando Magic');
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

  it('warns that tip-off has passed before the server says so', async () => {
    openApp('/games/t-soon');
    const card = await findCard('Dallas Mavericks at Oklahoma City Thunder');
    server.intercept = (name) => (name.startsWith('GET /games') ? 'offline' : undefined);
    await passTime(2.5 * 60_000);
    expect(card.getByText(/Tip-off time has passed/)).toBeInTheDocument();
    // The last good version stays on screen.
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
