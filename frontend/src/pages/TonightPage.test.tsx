import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { MockResponse } from '../../mock/api';
import type { GameDay } from '../api/types';
import {
  BUSY,
  findBox,
  goBack,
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

const LAKERS_WARRIORS = ['Los Angeles Lakers', 'Golden State Warriors'] as const;
const day = () => server.send({ method: 'GET', url: '/games' }).body as GameDay;
const todayLink = () => screen.getByRole('link', { name: 'Today' });
const grid = () => screen.findByRole('list', { name: 'Games' });

function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

describe('choosing the day', () => {
  it("asks the server for today instead of using the browser's date", async () => {
    openApp('/');
    // The test runs on December 25 local time.
    expect(await screen.findByText('Thursday, December 24')).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Back' })).not.toBeInTheDocument();
    expect(server.requests).toContain('GET /games');
    expect(server.requests.some((name) => name.includes('date='))).toBe(false);
  });

  it('steps through days in the URL and comes back to today', async () => {
    const { user } = openApp('/');
    await user.click(await screen.findByRole('link', { name: 'Next day' }));
    expect(location()).toBe('/?date=2026-12-25');
    expect(await screen.findByRole('heading', { name: 'Friday, December 25' })).toBeInTheDocument();
    await findBox('Boston Celtics', 'Philadelphia 76ers');

    // Today looks the same at its own address.
    await user.click(screen.getByRole('link', { name: 'Previous day' }));
    expect(location()).toBe(`/?date=${TODAY}`);
    expect(screen.getByRole('heading', { name: 'Vote' })).toBeInTheDocument();
    expect(screen.getByText('Thursday, December 24')).toBeInTheDocument();
    await user.click(await screen.findByRole('link', { name: 'Previous day' }));
    expect(location()).toBe('/?date=2026-12-23');
    // The one way back to today is between the two.
    expect(screen.queryByRole('navigation', { name: 'Back' })).not.toBeInTheDocument();
    await user.click(todayLink());
    expect(location()).toBe('/');
    expect(todayLink()).toHaveAttribute('aria-current', 'page');
    expect(todayLink()).toHaveFocus();
  });

  it('always has Today in the middle, and it is no link on the day itself', async () => {
    server.intercept = (name) => (name.startsWith('GET /games') ? 'offline' : undefined);
    const { unmount } = openApp('/');
    await screen.findByRole('alert');
    expect(todayLink()).not.toHaveAttribute('href');
    expect(screen.getByRole('button', { name: 'Choose a date' })).toBeDisabled();
    unmount();

    server.intercept = null;
    openApp('/?date=2026-12-26');
    const nav = within(await screen.findByRole('navigation', { name: 'Game day' }));
    expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Previous day',
      'Today',
      'Next day',
    ]);
    expect(todayLink()).toHaveAttribute('href', '/');
    expect(todayLink()).not.toHaveAttribute('aria-current');
  });

  it("knows today from the server on another day's page, also when it has the long address", async () => {
    openApp(`/?date=${TODAY}`);
    expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
    expect(todayLink()).toHaveAttribute('aria-current', 'page');
  });

  it('goes to a date from the calendar, and the focus returns to its button', async () => {
    const { user } = openApp('/');
    await findBox(...LAKERS_WARRIORS);
    const button = screen.getByRole('button', { name: 'Choose a date' });
    await user.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Friday, December 25, 2026' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(location()).toBe('/?date=2026-12-25');
    expect(button).toHaveFocus();
    await findBox('Boston Celtics', 'Philadelphia 76ers');

    await user.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Thursday, December 24, 2026, today' }));
    expect(location()).toBe(`/?date=${TODAY}`);
    expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
  });

  describe('after midnight in New York', () => {
    // The tests start at 8 PM there.
    const HOURS = 60 * 60_000;
    const sleep = (hours: number) => vi.setSystemTime(Date.now() + hours * HOURS);

    it('goes back to the day it says, which is no longer today', async () => {
      const { user } = openApp('/');
      await user.click(await screen.findByRole('link', { name: 'Next day' }));
      await screen.findByRole('heading', { name: 'Friday, December 25' });
      sleep(5);
      await user.click(screen.getByRole('link', { name: 'Previous day' }));
      expect(location()).toBe(`/?date=${TODAY}`);
      expect(
        await screen.findByRole('heading', { name: 'Thursday, December 24' }),
      ).toBeInTheDocument();
      expect(todayLink()).toHaveAttribute('href', '/');

      await user.click(screen.getByRole('button', { name: 'Choose a date' }));
      fireEvent.click(screen.getByRole('button', { name: 'Friday, December 25, 2026, today' }));
      expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
    });

    it('notices it on an open page, also when nobody touches it', async () => {
      openApp('/?date=2026-12-25');
      await waitFor(() => expect(todayLink()).toHaveAttribute('href', '/'));
      await findBox('Boston Celtics', 'Philadelphia 76ers');
      await passTime(100);
      sleep(5);
      await passTime(31_000);
      expect(screen.getByRole('heading', { name: 'Vote' })).toBeInTheDocument();
      expect(todayLink()).toHaveAttribute('aria-current', 'page');
    });

    it('shows the new games on Vote', async () => {
      openApp('/');
      await findBox(...LAKERS_WARRIORS);
      server.intercept = (name) => (name === 'GET /games' ? 'offline' : undefined);
      sleep(5);
      await passTime(31_000);
      // Without an answer nothing changes, whatever this clock says.
      expect(screen.getByText('Thursday, December 24')).toBeInTheDocument();
      server.intercept = null;
      await passTime(61_000);
      expect(screen.getByText('Friday, December 25')).toBeInTheDocument();
      await findBox('Boston Celtics', 'Philadelphia 76ers');
    });

    it('believes the server and not this clock, and does not keep asking all the time', async () => {
      const old = { date: TODAY, games: [], has_schedule: true };
      server.intercept = (name) => (name === 'GET /games' ? { status: 200, body: old } : undefined);
      openApp('/?date=2026-12-25');
      await waitFor(() => expect(server.count('GET /games')).toBe(1));
      sleep(5);
      await passTime(5 * 60_000);
      expect(screen.getByRole('heading', { name: 'Friday, December 25' })).toBeInTheDocument();
      expect(server.count('GET /games')).toBeLessThanOrEqual(7);
    });
  });

  it('says that it has no information for a date far away', async () => {
    const { user } = openApp('/?date=2030-07-01');
    expect(
      await screen.findByRole('heading', { name: 'No information for this date' }),
    ).toBeVisible();
    expect(screen.queryByText('No games on this day')).not.toBeInTheDocument();
    expect(screen.getByText('2030')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Go to today' }));
    expect(location()).toBe('/');
  });

  it('does not say so for an older server, which does not tell', async () => {
    server.intercept = (name) =>
      name === 'GET /games?date=2030-07-01'
        ? { status: 200, body: { date: '2030-07-01', games: [] } }
        : undefined;
    openApp('/?date=2030-07-01');
    expect(await screen.findByRole('heading', { name: 'No games on this day' })).toBeVisible();
  });

  it.each([
    ['0001-01-01', 'Next day', '/?date=0001-01-02', 'Previous day'],
    ['9999-12-31', 'Previous day', '/?date=9999-12-30', 'Next day'],
  ])('stops at the end of the calendar: %s', async (date, step, url, missing) => {
    openApp(`/?date=${date}`);
    await screen.findByRole('heading', { name: 'No information for this date' });
    expect(screen.getByRole('link', { name: step })).toHaveAttribute('href', url);
    expect(screen.queryByRole('link', { name: missing })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose a date' })).toBeEnabled();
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
    expect(screen.queryByRole('list', { name: 'Games' })).not.toBeInTheDocument();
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
    await findBox(...LAKERS_WARRIORS);
  });
});

describe('a game box', () => {
  it('shows both teams with their records, the away team first', async () => {
    openApp('/');
    const box = await findBox('New York Knicks', 'Boston Celtics');
    expect(box).toHaveTextContent(
      /^New York Knicks, 19-10 vs Boston Celtics, 21-8\. Live \d+-\d+ ·, Picked NY$/,
    );
    expect(box).toHaveAttribute('href', '/games/t-live-picked');
    expect(within(await grid()).getAllByRole('link')).toHaveLength(15);
  });

  it.each([
    // 9:30 PM in New York is the next morning in the test's time zone.
    ['Los Angeles Lakers', 'Golden State Warriors', /Fri (4:30 AM|04:30) ·, Not picked$/],
    ['Houston Rockets', 'Memphis Grizzlies', /Fri (4:40 AM|04:40) ·, Picked HOU$/],
    ['Brooklyn Nets', 'Orlando Magic', /Due to start ·, No pick$/],
    ['Chicago Bulls', 'Milwaukee Bucks', /Live \d+-\d+ ·, No pick$/],
    ['Miami Heat', 'Philadelphia 76ers', /Final 105-97 ·, No pick$/],
    ['Detroit Pistons', 'Indiana Pacers', /Final 121-99 ·, Correct$/],
    ['Toronto Raptors', 'Cleveland Cavaliers', /Final 110-103 ·, Wrong$/],
    ['Utah Jazz', 'Minnesota Timberwolves', /\. Postponed$/],
    ['LA Clippers', 'New Orleans Pelicans', /\. Postponed ·, No pick$/],
    ['Washington Wizards', 'Charlotte Hornets', /\. Cancelled$/],
  ])('says in one line how %s and %s stand', async (away, home, line) => {
    openApp('/');
    expect(await findBox(away, home)).toHaveTextContent(line);
  });

  it('marks only the games that can still be picked', async () => {
    openApp('/');
    await grid();
    const marked = [...document.querySelectorAll('.box-mine-open')].map((mark) =>
      mark.closest('a'),
    );
    expect(marked.map((box) => box?.id)).toEqual([
      'game-t-soon',
      'game-t-scheduled',
      'game-t-no-forecast',
      'game-t-neutral',
    ]);
  });

  it("never gives the bot's pick away, before or after my own pick", async () => {
    // The same day with the bot on one side, on the other, and without the bot.
    const boxes = [];
    for (const side of ['home', 'away', null] as const) {
      const { date, games } = day();
      const bot = side && { side, home_win_probability: 0.9, reasons: ['A telling reason.'] };
      server.intercept = (name) =>
        name === 'GET /games'
          ? { status: 200, body: { date, games: games.map((game) => ({ ...game, bot })) } }
          : undefined;
      const { unmount } = openApp('/');
      boxes.push((await grid()).outerHTML);
      unmount();
    }
    expect(boxes[1]).toBe(boxes[0]);
    expect(boxes[2]).toBe(boxes[0]);
    expect(boxes[0]).not.toMatch(/sixth man|bot|telling|90%/i);
  });
});

describe('from a box to its game and back', () => {
  it.each(['/', '/?date=2026-12-23'])('returns to the same box at %s', async (url) => {
    const teams: readonly [string, string] =
      url === '/' ? LAKERS_WARRIORS : ['Chicago Bulls', 'Boston Celtics'];
    const { user } = openApp(url);
    await user.click(await findBox(...teams));
    expect(
      await screen.findByRole('heading', { level: 1, name: teams.join(' at ') }),
    ).toBeInTheDocument();

    await user.click(screen.getAllByRole('link', { name: /^Back to/ })[0]!);
    expect(location()).toBe(url);
    const box = await findBox(...teams);
    await waitFor(() => expect(box).toHaveFocus());
  });

  it("finds the box again with the browser's Back button", async () => {
    const { user } = openApp('/');
    await user.click(await findBox(...LAKERS_WARRIORS));
    await screen.findByRole('article');
    goBack();
    const box = await findBox(...LAKERS_WARRIORS);
    await waitFor(() => expect(box).toHaveFocus());
  });

  it('shows a new pick on the box', async () => {
    const { user } = openApp('/');
    await user.click(await findBox(...LAKERS_WARRIORS));
    await user.click(await screen.findByRole('radio', { name: /Lakers/ }));
    await user.click(screen.getByRole('button', { name: /Lock in/ }));
    await screen.findByText('You locked in Los Angeles Lakers');
    expect(location()).toBe('/games/t-scheduled');
    await user.click(screen.getByRole('link', { name: 'Back to Vote' }));
    expect(await findBox(...LAKERS_WARRIORS)).toHaveTextContent('Picked LAL');
  });
});

describe('refreshing', () => {
  it('follows a game from tip-off to the final', async () => {
    openApp('/');
    const soon = await findBox('Dallas Mavericks', 'Oklahoma City Thunder');
    expect(soon).toHaveTextContent('Not picked');
    await passTime(2.5 * 60_000);
    expect(soon).toHaveTextContent('Live');
    await passTime(3 * 60_000);
    expect(soon).toHaveTextContent('Final 108-104');
  });

  it('keeps the last games when a refresh fails, and stays honest about the time', async () => {
    openApp('/');
    const soon = await findBox('Dallas Mavericks', 'Oklahoma City Thunder');
    server.intercept = (name) => (name === 'GET /games' ? 'offline' : undefined);
    await passTime(2.5 * 60_000);
    expect(soon).toHaveTextContent('Due to start');
    expect(screen.getByText(/These games may be out of date/)).toBeInTheDocument();
  });

  it('says that the server is busy, keeps the games and the login, and goes on refreshing', async () => {
    openApp('/');
    const soon = await findBox('Dallas Mavericks', 'Oklahoma City Thunder');
    server.intercept = () => BUSY;
    await passTime(2.5 * 60_000);
    expect(soon).toHaveTextContent('Due to start');
    expect(
      screen.getByText(
        /^These games may be out of date\. We're very busy\. Try again in a moment\.$/,
      ),
    ).toBeInTheDocument();
    expect(location()).toBe('/');
    server.intercept = null;
    await passTime(60_000);
    expect(soon).toHaveTextContent('Live');
    expect(screen.queryByText(/out of date/)).not.toBeInTheDocument();
  });

  it('stops while the tab is hidden and catches up when it is shown', async () => {
    openApp('/');
    await grid();
    setVisibility('hidden');
    const before = server.count('GET /games');
    await passTime(2 * 60_000);
    expect(server.count('GET /games')).toBe(before);
    setVisibility('visible');
    expect(server.count('GET /games')).toBe(before + 1);
  });

  it('does not poll a day where nothing is happening', async () => {
    openApp('/?date=2026-12-27');
    await findBox('Oklahoma City Thunder', 'New York Knicks');
    await passTime(5 * 60_000);
    expect(server.count('GET /games?date=2026-12-27')).toBe(1);
  });
});

it('has a fixed idea of today in these tests', () => {
  expect(server.send({ method: 'GET', url: '/games' }).body).toMatchObject({ date: TODAY });
});
