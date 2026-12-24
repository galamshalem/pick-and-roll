import { act, screen, waitFor } from '@testing-library/react';
import type { MockResponse } from '../../mock/api';
import {
  findCard,
  location,
  openApp,
  passTime,
  startServer,
  TODAY,
  type TestServer,
} from '../test/harness';

let server: TestServer;
beforeEach(() => {
  server = startServer();
  server.logIn();
});
afterEach(() => vi.useRealTimers());

const LAKERS_WARRIORS = 'Los Angeles Lakers at Golden State Warriors';

function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

describe('choosing the day', () => {
  it("asks the server for today instead of using the browser's date", async () => {
    openApp('/');
    // The test runs on December 25 local time.
    expect(await screen.findByText('Thursday, December 24')).toBeInTheDocument();
    expect(server.requests).toContain('GET /games');
    expect(server.requests.some((name) => name.includes('date='))).toBe(false);
  });

  it('steps through days in the URL and comes back to today', async () => {
    const { user } = openApp('/');
    await user.click(await screen.findByRole('link', { name: 'Next day' }));
    expect(location()).toBe('/?date=2026-12-25');
    expect(await screen.findByRole('heading', { name: 'Friday, December 25' })).toBeInTheDocument();
    await findCard('Boston Celtics at Philadelphia 76ers');

    // The day before tomorrow is today, which has the plain address.
    await user.click(screen.getByRole('link', { name: 'Previous day' }));
    expect(location()).toBe('/');
    await user.click(await screen.findByRole('link', { name: 'Previous day' }));
    expect(location()).toBe('/?date=2026-12-23');
    await user.click(screen.getByRole('link', { name: 'Back to tonight' }));
    expect(location()).toBe('/');
  });

  it('opens a day from a link and says when it is empty', async () => {
    openApp('/?date=2026-12-26');
    expect(await screen.findByRole('heading', { name: 'No games on this day' })).toBeVisible();
  });

  it('explains an impossible date without asking the server', async () => {
    openApp('/?date=2026-02-30');
    expect(await screen.findByRole('heading', { name: "That day doesn't exist" })).toBeVisible();
    expect(server.requests.some((name) => name.startsWith('GET /games'))).toBe(false);
  });

  it('ignores a slow answer for a day that was left', async () => {
    let answerLate = (_: MockResponse) => {};
    server.intercept = (name) =>
      name === 'GET /games?date=2026-12-25'
        ? new Promise((resolve) => (answerLate = resolve))
        : undefined;
    const { user } = openApp('/?date=2026-12-25');
    await user.click(await screen.findByRole('link', { name: 'Next day' }));
    await screen.findByRole('heading', { name: 'No games on this day' });
    await act(async () =>
      answerLate(server.send({ method: 'GET', url: '/games?date=2026-12-25' })),
    );
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it('shows a retry when the games fail to load, never the response body', async () => {
    server.intercept = (name) => (name === 'GET /games' ? 'html' : undefined);
    const { user } = openApp('/');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Something went wrong on the server',
    );
    expect(document.body).not.toHaveTextContent('secret');
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await findCard(LAKERS_WARRIORS);
  });
});

describe('every kind of game', () => {
  it('shows live, postponed and tip-off time today', async () => {
    openApp('/');
    const live = await findCard('Chicago Bulls at Milwaukee Bucks');
    expect(live.getByText('Live')).toBeInTheDocument();
    expect(live.getByText(/You didn't pick this game, and it has started/)).toBeInTheDocument();
    expect(live.getByRole('region', { name: "The Sixth Man's pick" })).toHaveTextContent(
      'The Sixth Man picks Milwaukee Bucks58%',
    );

    const postponed = await findCard('Utah Jazz at Minnesota Timberwolves');
    expect(postponed.getByText('Postponed')).toBeInTheDocument();
    expect(postponed.queryByRole('radio')).not.toBeInTheDocument();

    // 9:30 PM in New York is the next morning in the test's time zone.
    const scheduled = await findCard(LAKERS_WARRIORS);
    expect(scheduled.getByText(/^Fri, Dec 25, (4:30 AM|04:30)$/)).toBeInTheDocument();
    expect(await findCard('San Antonio Spurs vs Phoenix Suns')).toBeTruthy();
  });

  it('shows results with the points the server gave', async () => {
    openApp('/?date=2026-12-23');
    const correct = await findCard('Chicago Bulls at Boston Celtics');
    expect(correct.getByText('Correct')).toBeInTheDocument();
    expect(correct.getByText('+10 points')).toBeInTheDocument();

    const upset = await findCard('Dallas Mavericks at Minnesota Timberwolves');
    expect(upset.getByText('+15 points')).toBeInTheDocument();
    expect(upset.getByRole('list', { name: 'Points' })).toHaveTextContent(
      'Correct pick +10Upset bonus +5',
    );
    expect(upset.getByText('The Sixth Man was wrong.')).toBeInTheDocument();

    const heat = await findCard('Philadelphia 76ers at New York Knicks');
    expect(heat.getByRole('list', { name: 'Points' })).toHaveTextContent('Heat Check +2');

    const wrong = await findCard('Oklahoma City Thunder at San Antonio Spurs');
    expect(wrong.getByText('Wrong')).toBeInTheDocument();
    expect(wrong.getByText('0 points')).toBeInTheDocument();

    const noForecast = await findCard('Portland Trail Blazers at Phoenix Suns');
    expect(noForecast.getByText(/had no forecast for this game/)).toBeInTheDocument();

    const postponed = await findCard('Miami Heat at Milwaukee Bucks');
    expect(postponed.getByText(/Your pick stands/)).toBeInTheDocument();
    const cancelled = await findCard('Golden State Warriors at Los Angeles Lakers');
    expect(cancelled.getByText('Void')).toBeInTheDocument();
  });
});

describe('locking a pick', () => {
  it('needs a team first, then locks it and reveals the bot', async () => {
    const { user } = openApp('/');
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
    const { user } = openApp('/');
    const card = await findCard(LAKERS_WARRIORS);
    act(() => card.getByRole('radio', { name: /Lakers/ }).focus());
    await user.keyboard('{ArrowRight}');
    expect(card.getByRole('radio', { name: /Warriors/ })).toBeChecked();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(await card.findByText('You locked in Golden State Warriors')).toBeInTheDocument();
  });

  it('sends one request while saving', async () => {
    let answer = (_: MockResponse) => {};
    const { user } = openApp('/');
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
    const { user } = openApp('/');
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
      name === 'GET /games'
        ? { status: 200, body: { date: TODAY, games: [postponed] } }
        : undefined;
    openApp('/');
    const card = await findCard('Miami Heat at Milwaukee Bucks');
    expect(card.getByText(/This game needs a new date first/)).toBeInTheDocument();
  });

  it('reminds the user of injuries only while there is a pick to make', async () => {
    const { user } = openApp('/');
    const hint = "The Sixth Man can't see injuries. You can:";
    const card = await findCard(LAKERS_WARRIORS);
    expect(card.getByText(hint)).toBeInTheDocument();
    for (const name of [
      'Chicago Bulls at Milwaukee Bucks',
      'Miami Heat at Philadelphia 76ers',
      'Utah Jazz at Minnesota Timberwolves',
    ]) {
      expect((await findCard(name)).queryByText(hint)).not.toBeInTheDocument();
    }
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    await card.findByText('You locked in Los Angeles Lakers');
    expect(card.queryByText(hint)).not.toBeInTheDocument();
  });

  it('shows the first pick when another tab already locked one', async () => {
    const { user } = openApp('/');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    server.send({ method: 'POST', url: '/games/t-scheduled/pick', body: { side: 'home' } });

    await user.click(card.getByRole('button', { name: /Lock in/ }));
    expect(await card.findByRole('alert')).toHaveTextContent('The first one counts');
    expect(card.getByText('You locked in Golden State Warriors')).toBeInTheDocument();
  });

  it('explains a game that closed before the pick arrived', async () => {
    const { user } = openApp('/');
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
    const { user } = openApp('/');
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
    const { user } = openApp('/');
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
  it('follows a game from tip-off to the final and keeps an unlocked choice', async () => {
    const { user } = openApp('/');
    const later = await findCard(LAKERS_WARRIORS);
    await user.click(later.getByRole('radio', { name: /Lakers/ }));
    const soon = await findCard('Dallas Mavericks at Oklahoma City Thunder');
    await user.click(soon.getByRole('radio', { name: /Dallas/ }));
    await user.click(soon.getByRole('button', { name: /Lock in/ }));
    await soon.findByText('You locked in Dallas Mavericks');

    await passTime(2.5 * 60_000);
    expect(soon.getByText('Live')).toBeInTheDocument();
    await passTime(3 * 60_000);
    expect(soon.getByText('Final')).toBeInTheDocument();
    expect(soon.getByText('+15 points')).toBeInTheDocument();
    expect(later.getByRole('radio', { name: /Lakers/ })).toBeChecked();
  });

  it('keeps an unlocked choice when visiting another page', async () => {
    const { user } = openApp('/');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    await user.click(screen.getByRole('link', { name: 'My picks' }));
    await user.click(await screen.findByRole('link', { name: 'Tonight' }));
    const again = await findCard(LAKERS_WARRIORS);
    expect(again.getByRole('radio', { name: /Lakers/ })).toBeChecked();
  });

  it('warns that tip-off has passed before the server says so', async () => {
    openApp('/');
    const card = await findCard('Dallas Mavericks at Oklahoma City Thunder');
    server.intercept = (name) => (name === 'GET /games' ? 'offline' : undefined);
    await passTime(2.5 * 60_000);
    expect(card.getByText(/Tip-off time has passed/)).toBeInTheDocument();
    // The last good games stay on screen.
    expect(screen.getByText(/These games may be out of date/)).toBeInTheDocument();
  });

  it("shows the bot's pick when it arrives, and keeps an unlocked choice", async () => {
    const { user } = openApp('/?date=2026-12-25');
    const waiting = await findCard('Minnesota Timberwolves at Oklahoma City Thunder');
    expect(waiting.getByText(/picks on game day/)).toBeInTheDocument();
    const other = await findCard('Boston Celtics at Philadelphia 76ers');
    await user.click(other.getByRole('radio', { name: /Boston/ }));

    await passTime(2 * 60_000);
    expect(waiting.getByRole('region', { name: "The Sixth Man's pick" })).toHaveTextContent(
      'picks Oklahoma City Thunder62%',
    );
    expect(other.getByRole('radio', { name: /Boston/ })).toBeChecked();
    // Once it is there, the day is quiet again.
    const before = server.count('GET /games?date=2026-12-25');
    await passTime(10 * 60_000);
    expect(server.count('GET /games?date=2026-12-25')).toBe(before);
  });

  it('stops while the tab is hidden and catches up when it is shown', async () => {
    openApp('/');
    await findCard(LAKERS_WARRIORS);
    setVisibility('hidden');
    const before = server.count('GET /games');
    await passTime(2 * 60_000);
    expect(server.count('GET /games')).toBe(before);
    setVisibility('visible');
    expect(server.count('GET /games')).toBe(before + 1);
  });

  it('does not poll a day where nothing is happening', async () => {
    openApp('/?date=2026-12-27');
    await findCard('Oklahoma City Thunder at New York Knicks');
    await passTime(5 * 60_000);
    expect(server.count('GET /games?date=2026-12-27')).toBe(1);
  });

  it('does not let an older refresh undo a pick', async () => {
    const { user } = openApp('/');
    const card = await findCard(LAKERS_WARRIORS);
    await user.click(card.getByRole('radio', { name: /Lakers/ }));
    const old = server.send({ method: 'GET', url: '/games' });
    let answerLate = (_: MockResponse) => {};
    server.intercept = (name) =>
      name === 'GET /games' ? new Promise((resolve) => (answerLate = resolve)) : undefined;
    await passTime(31_000);
    await user.click(card.getByRole('button', { name: /Lock in/ }));
    await card.findByText('You locked in Los Angeles Lakers');
    await act(async () => answerLate(old));
    expect(card.getByText('You locked in Los Angeles Lakers')).toBeInTheDocument();
  });
});

it('has a fixed idea of today in these tests', () => {
  expect(server.send({ method: 'GET', url: '/games' }).body).toMatchObject({ date: TODAY });
});
