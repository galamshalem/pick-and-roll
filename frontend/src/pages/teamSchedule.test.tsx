import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Game, TeamSchedule } from '../api/types';
import {
  backLinks,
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

const LAKERS = '/?team=13';
const GET = 'GET /teams/13/games';
const schedule = () => server.send({ method: 'GET', url: '/teams/13/games' }).body as TeamSchedule;
const answerWith = (change: (body: TeamSchedule) => object) => {
  const body = change(schedule());
  server.intercept = (name) => (name === GET ? { status: 200, body } : undefined);
};
const boxes = () => [...document.querySelectorAll('.game-box')].map(({ id }) => id);
const title = (name = 'Los Angeles Lakers') => screen.findByRole('heading', { level: 1, name });

describe('finding a team on Vote', () => {
  const box = () => screen.findByRole('searchbox', { name: "Find a team's games" });
  const teams = () =>
    within(screen.getByRole('list', { name: 'Teams' }))
      .getAllByRole('link')
      .map((link) => link.textContent);

  it('loads the teams only when somebody types, and opens the one that was chosen', async () => {
    const { user } = openApp('/');
    const search = await box();
    await user.click(search);
    expect(server.count('GET /teams')).toBe(0);
    await user.type(search, 'los');
    await waitFor(() => expect(teams()).toEqual(['Los Angeles Lakers']));
    expect(screen.getByText('1 team')).toHaveRole('status');
    expect(server.count('GET /teams')).toBe(1);
    await user.click(screen.getByRole('link', { name: 'Los Angeles Lakers' }));
    expect(location()).toBe(LAKERS);
    await title();
    expect(screen.getByRole('main')).toHaveFocus();
    expect(backLinks()).toEqual(['Vote']);
    goBack();
    expect(await screen.findByRole('heading', { name: 'Vote' })).toBeInTheDocument();
  });

  it('works with the keyboard: arrows, and Enter for the only match', async () => {
    const { user } = openApp('/');
    const search = await box();
    await user.type(search, 'new');
    await waitFor(() => expect(teams()).toHaveLength(2));
    await user.keyboard('{ArrowDown}{ArrowDown}');
    const [first, second] = screen.getAllByRole('link', { name: /^New \w+ \w+$/ });
    expect(second).toHaveFocus();
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(search).toHaveFocus();
    // Several: Enter leaves the choice open.
    await user.keyboard('{Enter}');
    expect(first).toHaveFocus();
    expect(location()).toBe('/');

    await user.clear(search);
    await user.type(search, 'ny{Enter}');
    expect(location()).toBe('/?team=18');
  });

  it('says how many there are, and helps when none matches', async () => {
    const { user } = openApp('/');
    const search = await box();
    await user.type(search, 'a');
    expect(await screen.findByText(/^6 of \d+ teams\. Keep typing/)).toBeInTheDocument();
    expect(teams()).toHaveLength(6);
    await user.type(search, 'zzz');
    expect(screen.getByText(/^No team matches\. Try a city/)).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Teams' })).not.toBeInTheDocument();
  });

  it('can try again when the teams fail to load', async () => {
    server.intercept = (name) => (name === 'GET /teams' ? 'offline' : undefined);
    const { user } = openApp('/');
    await user.type(await box(), 'ny');
    expect(await screen.findByText(/^Can't reach the server/)).toBeInTheDocument();
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(teams()).toEqual(['New York Knicks']));
    // The button is gone, so the focus needs another place.
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(await box()).toHaveFocus();
  });

  it('stays on Try again when that fails too', async () => {
    server.intercept = (name) => (name === 'GET /teams' ? 'offline' : undefined);
    const { user } = openApp('/');
    await user.type(await box(), 'ny');
    const again = await screen.findByRole('button', { name: 'Try again' });
    await user.tab();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(server.count('GET /teams')).toBe(2));
    await passTime(100);
    expect(again).toHaveFocus();
  });

  it("puts the Lakers and Clippers first for 'la'", async () => {
    const { user } = openApp('/');
    await user.type(await box(), 'la');
    await waitFor(() => expect(teams().slice(0, 2)).toEqual(['LA Clippers', 'Los Angeles Lakers']));
  });

  describe('the panel with the matches', () => {
    const isOpen = () => screen.queryByRole('list', { name: 'Teams' }) !== null;
    const openNy = async (url = '/') => {
      const { user } = openApp(url);
      const search = await box();
      await user.type(search, 'ny');
      await waitFor(isOpenNow);
      return { user, search };
    };
    const isOpenNow = () => expect(isOpen()).toBe(true);

    it('closes with Escape, keeps the text, and opens again by typing, a click or an arrow', async () => {
      const { user, search } = await openNy();
      await user.keyboard('{ArrowDown}{Escape}');
      expect(isOpen()).toBe(false);
      expect(screen.queryByText('1 team')).not.toBeInTheDocument();
      expect(search).toHaveValue('ny');
      expect(search).toHaveFocus();
      await user.click(search);
      isOpenNow();
      await user.keyboard('{Escape}{ArrowDown}');
      isOpenNow();
      expect(search).toHaveFocus();
      await user.keyboard('{Escape}{Backspace}');
      isOpenNow();
      // Enter shows the matches first: nobody goes to a team they don't see.
      await user.keyboard('y{Escape}{Enter}');
      isOpenNow();
      expect(location()).toBe('/');
    });

    it('keeps Escape from the browser, which would empty the box', async () => {
      const { search } = await openNy();
      expect(fireEvent.keyDown(search, { key: 'Escape' })).toBe(false);
      expect(fireEvent.keyDown(search, { key: 'Escape' })).toBe(true);
    });

    it('closes when the focus goes on, not on the way to a match, and opens when it is back', async () => {
      const { user, search } = await openNy();
      await user.tab();
      expect(screen.getByRole('link', { name: 'New York Knicks' })).toHaveFocus();
      await user.tab();
      expect(isOpen()).toBe(false);
      expect(search).toHaveValue('ny');
      search.focus();
      await waitFor(isOpenNow);
    });

    it('closes with a press elsewhere, but not with one on itself', async () => {
      const { user, search } = await openNy();
      await user.click(screen.getByText('1 team'));
      isOpenNow();
      expect(search).toHaveFocus();
      // An iPhone leaves the focus where it is.
      fireEvent.pointerDown(screen.getByRole('heading', { level: 1 }));
      expect(isOpen()).toBe(false);
      expect(search).toHaveValue('ny');
    });

    it('comes before the day buttons only where it is beside the title', async () => {
      const follows = (search: HTMLElement) =>
        !!(
          screen.getByRole('navigation', { name: 'Game day' }).compareDocumentPosition(search) &
          Node.DOCUMENT_POSITION_FOLLOWING
        );
      const { user, search } = await openNy();
      expect(follows(search)).toBe(true);
      // As wide as a tablet: enough for "Vote", not for a date.
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (media) =>
          Object.assign(new EventTarget(), {
            matches: Number(/\d+/.exec(media)?.[0]) <= 48,
          }) as MediaQueryList,
      );
      await user.click(screen.getByRole('link', { name: 'Next day' }));
      await screen.findByRole('heading', { level: 1, name: /December 25/ });
      expect(follows(await box())).toBe(true);
      await user.click(screen.getByRole('link', { name: 'Today' }));
      await screen.findByRole('heading', { level: 1, name: 'Vote' });
      expect(follows(await box())).toBe(false);
      expect(await box()).toHaveValue('ny');
    });
  });

  describe('with Enter before the teams have loaded', () => {
    const TEAMS_LATE_MS = 5000;
    const typeEarly = async (keys: string) => {
      server.intercept = ((name: string) =>
        name === 'GET /teams'
          ? new Promise((resolve) => setTimeout(() => resolve(undefined), TEAMS_LATE_MS))
          : undefined) as unknown as TestServer['intercept'];
      const { user } = openApp('/');
      await user.type(await box(), keys);
      expect(screen.getByText('Loading teams…')).toBeInTheDocument();
      expect(location()).toBe('/');
      return user;
    };

    it('opens the only match when they arrive', async () => {
      await typeEarly('ny{Enter}');
      await passTime(TEAMS_LATE_MS);
      await waitFor(() => expect(location()).toBe('/?team=18'));
    });

    it('goes to the first of several', async () => {
      await typeEarly('new{Enter}');
      await passTime(TEAMS_LATE_MS);
      await waitFor(() => expect(teams()).toHaveLength(2));
      expect(screen.getByRole('link', { name: teams()[0]! })).toHaveFocus();
      expect(location()).toBe('/');
    });

    it('forgets it when the text was changed since', async () => {
      const user = await typeEarly('n{Enter}');
      await user.keyboard('y');
      await passTime(TEAMS_LATE_MS);
      await waitFor(() => expect(teams()).toEqual(['New York Knicks']));
      expect(location()).toBe('/');
      expect(await box()).toHaveFocus();
    });

    it('forgets it when somebody has gone on to something else', async () => {
      const user = await typeEarly('ny{Enter}');
      await user.tab();
      await passTime(TEAMS_LATE_MS);
      expect(location()).toBe('/');
      await user.click(await box());
      await waitFor(() => expect(teams()).toEqual(['New York Knicks']));
      expect(location()).toBe('/');
    });
  });
});

describe('the games of a team', () => {
  it('shows the coming ones by month with their dates, and the earlier ones apart', async () => {
    const { user } = openApp(LAKERS);
    await title();
    expect(document.title).toBe('Los Angeles Lakers games | Pick & Roll');
    expect(boxes()).toEqual(['game-t-scheduled', 'game-n-3']);
    const month = screen.getByRole('list', { name: 'December 2026' });
    expect(within(month).getAllByRole('link')[0]).toHaveAccessibleName(
      /^Thu, Dec 24 ?\. ?Los Angeles Lakers,.*Golden State Warriors,.*Not picked$/,
    );
    expect(screen.getByText('Later games may be missing here.')).toBeInTheDocument();

    const earlier = screen.getByRole('link', { name: /^Earlier games \(\d+\)$/ });
    expect(earlier).not.toHaveAttribute('aria-current');
    await user.click(earlier);
    expect(location()).toBe(`${LAKERS}&show=earlier`);
    expect(earlier).toHaveAttribute('aria-current', 'true');
    const dates = boxes().map((id) => server.game(id.slice(5)).date);
    expect(dates.length).toBeGreaterThan(2);
    expect(dates).toEqual(dates.toSorted().reverse());
    expect(screen.queryByText(/may be missing/)).not.toBeInTheDocument();
  });

  it('leads to a game and back to the same box, with one arrow, and shows the pick', async () => {
    const { user } = openApp(LAKERS);
    await title();
    fireEvent.click(document.getElementById('game-n-3')!);
    await user.click(await screen.findByRole('radio', { name: /Lakers/ }));
    await user.click(screen.getByRole('button', { name: /Lock in/ }));
    await screen.findByText('You locked in Los Angeles Lakers');
    // Tomorrow's game: true for any day that is still to come.
    expect(screen.getByText(/The Sixth Man picks on game day/)).toBeInTheDocument();
    expect(backLinks()).toEqual(['Back to LAL games']);
    await user.click(screen.getByRole('link', { name: 'Back to LAL games' }));
    await title();
    const box = document.getElementById('game-n-3');
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveTextContent('Picked LAL');
    expect(backLinks()).toEqual(['Vote']);
  });

  it('finds the box on the other list when the game has ended meanwhile', async () => {
    openApp(LAKERS);
    await title();
    fireEvent.click(document.getElementById('game-t-scheduled')!);
    await screen.findByRole('article');
    answerWith((body) => ({
      ...body,
      games: body.games.map((game): Game =>
        game.id === 't-scheduled' ? { ...game, status: 'final' } : game,
      ),
    }));
    fireEvent.click(screen.getByRole('link', { name: 'Back to LAL games' }));
    await title();
    await waitFor(() => expect(document.getElementById('game-t-scheduled')).toHaveFocus());
    expect(screen.getByRole('link', { name: /^Earlier/ })).toHaveAttribute('aria-current');
    fireEvent.click(screen.getByRole('link', { name: /^Coming/ }));
    expect(boxes()).not.toContain('game-t-scheduled');
  });

  it('refreshes while a game is live, and is quiet otherwise until a tip-off', async () => {
    openApp('/?team=18');
    await title('New York Knicks');
    const before = server.count('GET /teams/18/games');
    await passTime(31_000);
    expect(server.count('GET /teams/18/games')).toBe(before + 1);
  });

  it('asks once at tip-off when nothing was going on before', async () => {
    openApp(LAKERS);
    await title();
    const before = server.count(GET);
    await passTime(89 * 60_000);
    expect(server.count(GET)).toBe(before);
    await passTime(90_000);
    expect(server.count(GET)).toBeGreaterThan(before);
    expect(screen.getByText(/^Live/)).toBeInTheDocument();
  });

  it('loads only the first logos at once', async () => {
    answerWith((body) => ({
      ...body,
      games: Array.from({ length: 82 }, (_, n) => ({ ...body.games.at(-1)!, id: `g-${n}` })),
    }));
    openApp(LAKERS);
    await title();
    expect(boxes()).toHaveLength(82);
    expect(document.querySelectorAll('.game-box img[loading="eager"]')).toHaveLength(12);
  });

  it('says what is missing only when something is', async () => {
    answerWith((body) => ({ ...body, is_complete: true }));
    openApp(LAKERS);
    await title();
    expect(screen.queryByText(/may be missing/)).not.toBeInTheDocument();
  });

  it('says so without games', async () => {
    answerWith((body) => ({ ...body, games: [] }));
    openApp(LAKERS);
    expect(await screen.findByRole('heading', { name: 'No games yet' })).toBeInTheDocument();
  });

  it('says so when the season is over', async () => {
    answerWith((body) => ({ ...body, games: body.games.slice(0, 1) }));
    openApp(LAKERS);
    expect(await screen.findByRole('heading', { name: 'No coming games' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Earlier games (1)' })).toBeInTheDocument();
  });

  it.each(['999', '..', '%2Fgames'])('explains an unknown team: %s', async (id) => {
    openApp(`/?team=${id}`);
    await title("We don't know that team");
    expect(backLinks()).toEqual(['Vote']);
    expect(server.requests.filter((name) => name.includes('games'))).toEqual(
      id === '999' ? ['GET /teams/999/games'] : [],
    );
  });

  it('can retry a failure', async () => {
    server.intercept = (name) => (name === GET ? 'html' : undefined);
    const { user } = openApp(LAKERS);
    await screen.findByRole('alert');
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await title();
  });
});
