import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Recap } from '../api/types';
import {
  backLinks,
  findCard,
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

const YESTERDAY = '2026-12-23';
const recap = (date = '') =>
  server.send({ method: 'GET', url: `/recap${date && `?date=${date}`}` }).body as Recap;
const answerWith = (change: (body: Recap) => object, date = '') => {
  const body = change(recap(date));
  server.intercept = (name) => (name.startsWith('GET /recap') ? { status: 200, body } : undefined);
};
const dayOf = (name: string) => screen.findByText(name, { selector: '.hero-date' });
const step = (name: string) => screen.findByRole('link', { name });
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((one) => one.textContent);

describe('the days', () => {
  it('opens from the menu at the newest day with a result, and says how I did', async () => {
    const { user } = openApp('/teams');
    const menu = screen.findByRole('navigation', { name: 'Main' });
    const items = within(await menu).getAllByRole('link');
    expect(items.map((item) => item.textContent)).toEqual([
      'Vote',
      'Recap',
      'Teams',
      'My picks',
      'Leagues',
    ]);
    await user.click(items[1]!);
    expect(await screen.findByRole('heading', { level: 1, name: 'Recap' })).toBeInTheDocument();
    expect(await dayOf('Thursday, December 24, 2026')).toBeInTheDocument();
    expect(items[1]).toHaveAttribute('aria-current', 'page');
    expect(server.requests).toContain('GET /recap');
    // The live one that I picked doesn't count.
    expect(screen.getByText('You got 1 of 2 right, +10 points')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Latest' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('link', { name: 'Next day' })).not.toBeInTheDocument();
    expect(backLinks()).toEqual(['Vote']);
  });

  it('says nothing about picks to somebody without any', async () => {
    server.signUp();
    openApp('/recap');
    await findCard('Detroit Pistons at Indiana Pacers');
    expect(screen.queryByText(/^You got/)).not.toBeInTheDocument();
  });

  it("goes along the server's days, not the calendar, and back to the latest", async () => {
    answerWith((body) => ({ ...body, previous_date: '2026-12-20' }));
    const { user } = openApp('/recap');
    const previous = await step('Previous day');
    expect(previous).toHaveAttribute('href', '/recap?date=2026-12-20');
    server.intercept = null;
    await user.click(previous);
    expect(location()).toBe('/recap?date=2026-12-20');
    await dayOf('Sunday, December 20, 2026');
    expect(await step('Next day')).toHaveAttribute('href', '/recap?date=2026-12-21');
    await user.click(await step('Latest'));
    expect(location()).toBe('/recap');
    await dayOf('Thursday, December 24, 2026');
    // The link is plain text now, and keeps the keyboard's place.
    await waitFor(() => expect(screen.getByRole('link', { name: 'Latest' })).toHaveFocus());
  });

  it('gives the keyboard a place when the last arrow ends', async () => {
    const { user } = openApp(`/recap?date=${YESTERDAY}`);
    await user.click(await step('Next day'));
    await dayOf('Thursday, December 24, 2026');
    await waitFor(() => expect(screen.getByRole('link', { name: 'Latest' })).toHaveFocus());
  });

  it('opens any date from the calendar', async () => {
    const { user } = openApp('/recap');
    await dayOf('Thursday, December 24, 2026');
    await user.click(screen.getByRole('button', { name: 'Choose a date' }));
    await user.click(screen.getByRole('button', { name: /^Tuesday, December 22, 2026/ }));
    expect(location()).toBe('/recap?date=2026-12-22');
    await dayOf('Tuesday, December 22, 2026');
  });

  it('keeps the last day while the next one loads, and never shows a late older answer', async () => {
    const answers: Record<string, () => void> = {};
    const { user } = openApp('/recap');
    await findCard('Detroit Pistons at Indiana Pacers');
    server.intercept = ((name: string) =>
      name.startsWith('GET /recap')
        ? new Promise((resolve) => (answers[name] = () => resolve(undefined)))
        : undefined) as unknown as TestServer['intercept'];
    await user.click(await step('Previous day'));
    // Everything on the page still belongs together.
    expect(screen.getByText('Thursday, December 24, 2026')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: /Indiana Pacers/ })).toBeInTheDocument();
    expect(screen.queryByText(/Loading/)).not.toBeInTheDocument();
    goBack();
    await act(async () => answers['GET /recap']!());
    await act(async () => answers[`GET /recap?date=${YESTERDAY}`]!());
    await passTime(100);
    expect(screen.getByText('Thursday, December 24, 2026')).toBeInTheDocument();
  });

  it('does not show the last day when the next one fails', async () => {
    const { user } = openApp('/recap');
    await findCard('Detroit Pistons at Indiana Pacers');
    server.intercept = (name) => (name.startsWith('GET /recap') ? 'offline' : undefined);
    await user.click(await step('Previous day'));
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the server");
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(screen.getByText('Wednesday, December 23, 2026')).toBeInTheDocument();
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await findCard('Chicago Bulls at Boston Celtics');
  });

  it('refuses an address that is no day', async () => {
    openApp('/recap?date=2026-02-30');
    await screen.findByRole('heading', { name: "That day doesn't exist" });
    expect(server.requests.some((name) => name.startsWith('GET /recap'))).toBe(false);
    expect(screen.getByRole('link', { name: 'Latest recap' })).toHaveAttribute('href', '/recap');
  });
});

describe('a game', () => {
  it('has the points of every quarter, the winner in words, and who was best', async () => {
    openApp(`/recap?date=${YESTERDAY}`);
    const card = await findCard('Chicago Bulls at Boston Celtics');
    const table = card.getByRole('table', { name: 'Points in each quarter' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((one) => one.querySelector('.visually-hidden')?.textContent ?? one.textContent),
    ).toEqual(['Team', 'Quarter 1', 'Quarter 2', 'Quarter 3', 'Quarter 4', 'Total']);
    const [, away, home] = within(table).getAllByRole('row');
    expect(within(away!).getByRole('rowheader')).toHaveTextContent(/Chicago Bulls$/);
    expect(within(home!).getByRole('rowheader')).toHaveTextContent(/Boston Celtics\s*Won$/);
    const numbers = cells(home!).map(Number);
    expect(numbers.at(-1)).toBe(118);
    expect(numbers.slice(0, 4).reduce((sum, one) => sum + one)).toBe(118);

    expect(card.getByText(/^\d+ points, 8 rebounds, 1 assist$/)).toBeInTheDocument();
    expect(card.getByText('Unusual events')).toBeInTheDocument();
    expect(card.getByText('Boston Celtics came back from 17 points behind')).toBeInTheDocument();
    expect(card.getByText(/^Flagrant fouls by .* and /)).toBeInTheDocument();
  });

  it('has a column for each of three overtimes', async () => {
    openApp(`/recap?date=${YESTERDAY}`);
    const card = await findCard('Philadelphia 76ers at New York Knicks');
    const names = card.getAllByRole('columnheader').map((one) => one.firstChild?.textContent);
    expect(names.slice(5)).toEqual(['OT', 'OT2', 'OT3', 'Total']);
    expect(card.getByText('Triple overtime')).toBeInTheDocument();
  });

  it('never says that nothing happened', async () => {
    openApp(`/recap?date=${YESTERDAY}`);
    const card = await findCard('Oklahoma City Thunder at San Antonio Spurs');
    expect(card.queryByText(/event|nothing|nobody|injur/i)).not.toBeInTheDocument();
  });

  it('does not link a player who has no page', async () => {
    openApp(`/recap?date=${YESTERDAY}`);
    const card = await findCard('Dallas Mavericks at Minnesota Timberwolves');
    const [dallas, minnesota] = card
      .getByText('Best players')
      .nextElementSibling!.querySelectorAll('li');
    expect(within(dallas!).queryByRole('link')).not.toBeInTheDocument();
    expect(within(minnesota!).getByRole('link')).toBeInTheDocument();
  });

  it('shows what there is before the details, and small lines for the rest', async () => {
    openApp('/recap');
    const waiting = await findCard('Toronto Raptors at Cleveland Cavaliers');
    expect(waiting.getByText('The details are not here yet.')).toBeInTheDocument();
    expect(waiting.getByRole('table', { name: 'Score' })).toHaveTextContent('Won');
    const live = await findCard('New York Knicks at Boston Celtics');
    expect(live.getByText('Still playing')).toBeInTheDocument();
    expect(live.queryByText('Won')).not.toBeInTheDocument();

    const others = screen.getByRole('region', { name: 'Other games' });
    const lines = within(others)
      .getAllByRole('listitem')
      .map((one) => one.textContent);
    expect(lines).toContain('Utah Jazz at Minnesota Timberwolves Postponed');
    expect(lines).toContain('Washington Wizards at Charlotte Hornets Cancelled');
    expect(lines).toContain('Brooklyn Nets at Orlando Magic Due to start');
    expect(lines.some((line) => /Warriors Not started, tip-off /.test(line))).toBe(true);
  });
});

describe('the way back', () => {
  it('leads from a game to its box on this day, also from the newest one', async () => {
    const { user } = openApp('/recap');
    const card = await findCard('Miami Heat at Philadelphia 76ers');
    await user.click(card.getByRole('link', { name: 'Miami Heat at Philadelphia 76ers' }));
    await screen.findByRole('heading', { level: 1, name: 'Miami Heat at Philadelphia 76ers' });
    expect(backLinks()).toEqual(['Back to Recap']);
    // Through a team and back it is still there.
    await user.click(await screen.findByRole('link', { name: 'Players & injuries, Miami Heat' }));
    await user.click(await screen.findByRole('link', { name: 'Back to MIA at PHI' }));
    await user.click(await screen.findByRole('link', { name: 'Back to Recap' }));
    expect(location()).toBe(`/recap?date=${TODAY}`);
    await waitFor(() => expect(document.getElementById('game-t-final')).toHaveFocus());
  });

  it('leads from a player to his place, and from his team too', async () => {
    const { user } = openApp(`/recap?date=${YESTERDAY}`);
    const card = await findCard('Oklahoma City Thunder at San Antonio Spurs');
    const player = card.getAllByRole('link')[1]!;
    const name = player.textContent;
    await user.click(player);
    await screen.findByRole('heading', { level: 1, name });
    expect(backLinks()).toEqual(['Back to Recap']);
    await user.click(screen.getByRole('link', { name: 'Oklahoma City Thunder' }));
    // One step at a time: the team leads to the player, and the player still to the recap.
    await user.click(await screen.findByRole('link', { name: `Back to ${name}` }));
    await user.click(await screen.findByRole('link', { name: 'Back to Recap' }));
    expect(location()).toBe(`/recap?date=${YESTERDAY}`);
    await waitFor(() => expect(document.getElementById('game-y-wrong-away')).toHaveFocus());
  });
});

describe('refreshing', () => {
  const asked = () => server.requests.filter((name) => name.startsWith('GET /recap')).length;

  it('asks again while a game is on, and keeps the page when that fails', async () => {
    openApp('/recap');
    await findCard('New York Knicks at Boston Celtics');
    await passTime(61_000);
    expect(asked()).toBe(2);
    server.intercept = (name) => (name.startsWith('GET /recap') ? 'offline' : undefined);
    await passTime(61_000);
    expect(await screen.findByText(/^This recap may be out of date\./)).toBeInTheDocument();
    await findCard('New York Knicks at Boston Celtics');
  });

  it('asks again while details are missing, but not while the tab is hidden', async () => {
    openApp(`/recap?date=${YESTERDAY}`);
    await findCard('Utah Jazz at Denver Nuggets');
    await passTime(61_000);
    expect(asked()).toBe(2);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    await passTime(5 * 60_000);
    expect(asked()).toBe(2);
    vi.restoreAllMocks();
  });

  describe('a tab that is left open', () => {
    const MINUTES = 60_000;
    /** All is there on the 23rd, and the server knows no later result. */
    const overnight = () => {
      const old = recap(YESTERDAY);
      const complete = old.games.filter(({ details }) => details);
      let isNight = true;
      server.intercept = (name) =>
        isNight && name.startsWith('GET /recap')
          ? { status: 200, body: { ...old, games: complete, next_date: null } }
          : undefined;
      return () => (isNight = false);
    };
    const wednesday = 'Wednesday, December 23, 2026';

    it('moves to the new day without a date in the address', async () => {
      const morning = overnight();
      openApp('/recap');
      await dayOf(wednesday);
      await passTime(9 * MINUTES);
      expect(asked()).toBe(1);
      morning();
      await passTime(2 * MINUTES);
      expect(await dayOf('Thursday, December 24, 2026')).toBeInTheDocument();
    });

    it('stays on a day from the address, and only wakes up the arrow', async () => {
      const morning = overnight();
      openApp(`/recap?date=${YESTERDAY}`);
      await dayOf(wednesday);
      expect(screen.queryByRole('link', { name: 'Next day' })).not.toBeInTheDocument();
      // The calm timer starts once the page knows that this is the newest day.
      await passTime(100);
      morning();
      await passTime(11 * MINUTES);
      expect(await step('Next day')).toHaveAttribute('href', `/recap?date=${TODAY}`);
      expect(screen.getByRole('link', { name: 'Latest' })).toHaveAttribute('href', '/recap');
      expect(screen.getByText(wednesday)).toBeInTheDocument();
    });

    it('does not ask while it is hidden', async () => {
      overnight();
      openApp('/recap');
      await dayOf(wednesday);
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      await passTime(60 * MINUTES);
      expect(asked()).toBe(1);
      vi.restoreAllMocks();
    });

    it('asks at once when Recap is pressed in the menu, and leaves the page in its place', async () => {
      const morning = overnight();
      const { user } = openApp('/recap');
      await dayOf(wednesday);
      const card = screen.getAllByRole('article')[0];
      const scroll = vi.spyOn(window, 'scrollTo');
      const menuItem = screen.getByRole('link', { name: 'Recap' });
      await user.click(menuItem);
      await waitFor(() => expect(asked()).toBe(2));
      await passTime(100);
      // Nothing is new: the same page, at the same place.
      expect(screen.getAllByRole('article')[0]).toBe(card);
      expect(scroll).not.toHaveBeenCalled();
      expect(menuItem).toHaveFocus();
      morning();
      await user.click(menuItem);
      expect(await dayOf('Thursday, December 24, 2026')).toBeInTheDocument();
      expect(asked()).toBe(3);
    });

    it('asks once when the menu leads from an older day to the newest', async () => {
      const { user } = openApp('/recap?date=2026-12-20');
      await dayOf('Sunday, December 20, 2026');
      await user.click(screen.getByRole('link', { name: 'Recap' }));
      await dayOf('Thursday, December 24, 2026');
      expect(asked()).toBe(2);
    });
  });

  it('is quiet when all is there', async () => {
    openApp('/recap?date=2026-12-20');
    await screen.findAllByRole('article');
    await passTime(30 * 60_000);
    expect(asked()).toBe(1);
  });
});

describe('without results', () => {
  it.each([
    ['2026-12-26', 'No games on this day'],
    ['2020-01-01', 'No information for this date'],
    ['2026-12-25', 'No results on this day'],
  ])('says why on %s', async (date, title) => {
    openApp(`/recap?date=${date}`);
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Latest' })).toHaveAttribute('href', '/recap');
  });

  it('says so when no game has ended yet', async () => {
    answerWith((body) => ({ ...body, previous_date: null, next_date: null, games: [] }));
    openApp('/recap');
    expect(await screen.findByRole('heading', { name: 'No finished games yet' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Previous day' })).not.toBeInTheDocument();
  });
});
