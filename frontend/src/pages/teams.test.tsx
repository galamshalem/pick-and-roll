import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { TeamPage, TeamStanding } from '../api/types';
import {
  backLinks,
  findCard,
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

const WARRIORS = '/teams/9';
const NUGGETS = '/teams/7';
const MAVERICKS = '/teams/6';
const SUNS = '/teams/21';
const TRAIL_BLAZERS = '/teams/22';
const LAKERS_WARRIORS = 'Los Angeles Lakers at Golden State Warriors';

const names = () =>
  screen
    .getAllByRole('rowheader')
    .map((cell) => cell.querySelector('.player-name')?.textContent ?? '');
const findRow = (name: string) => screen.findByRole('row', { name: new RegExp(`^${name}`) });
const sortButton = (name: RegExp) => screen.getByRole('button', { name });

describe('the list of teams', () => {
  const search = () => screen.getByLabelText('Find a team');
  const conference = (name: 'East' | 'West') => within(screen.getByRole('region', { name }));
  const rows = (name: 'East' | 'West') =>
    conference(name)
      .queryAllByRole('link')
      .map((link) => link.getAttribute('href'));
  const openTeams = async (url = '/teams') => {
    const app = openApp(url);
    await screen.findByRole('region', { name: 'East' });
    return app;
  };
  const isShown = (state: DocumentVisibilityState) => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    fireEvent(document, new Event('visibilitychange'));
  };

  it('finds one of the 30 teams from the navigation', async () => {
    const { user } = openApp('/');
    await user.click(await screen.findByRole('link', { name: 'Teams' }));
    await screen.findByRole('region', { name: 'East' });
    expect(rows('East')).toHaveLength(15);
    expect(rows('West')).toHaveLength(15);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'East',
      'West',
    ]);
    expect(screen.getByText(/^Ordered by winning percentage/)).toHaveTextContent(
      "Ordered by winning percentage, and ties are broken by the NBA's rules. Teams that the rules can't separate share a place. Places 1 to 6 go to the playoffs, 7 to 10 to the play-in.",
    );

    await user.type(search(), 'state WAR');
    expect(screen.getByText('1 of 30 teams')).toBeInTheDocument();
    await user.click(
      screen.getByRole('link', { name: 'Place 8 Golden State Warriors Record 15-15' }),
    );
    expect(await screen.findByRole('heading', { name: 'Golden State Warriors' })).toBeVisible();
    // Not opened from a game, so there is no game to go back to.
    expect(backLinks()).toEqual(['Back to all teams']);
    await user.click(screen.getByRole('link', { name: 'Back to all teams' }));
    expect(await screen.findByRole('region', { name: 'East' })).toBeVisible();
    expect(rows('East')).toHaveLength(15);
  });

  it('gives teams with the same percentage the same place, and skips the next', async () => {
    await openTeams();
    const names = conference('East')
      .getAllByRole('link')
      .slice(6, 11)
      .map((link) => link.querySelector('.standing-place')?.lastChild?.textContent);
    expect(names).toEqual(['7', '8', '8', '10', '11']);
    expect(
      conference('East').getByRole('link', { name: 'Place 8 Atlanta Hawks Record 15-15' }),
    ).toBeInTheDocument();
    expect(
      conference('East').getByRole('link', { name: 'Place 8 Milwaukee Bucks Record 14-14' }),
    ).toBeInTheDocument();
  });

  it("shows the server's order and places without working them out again", async () => {
    const teams = server.send({ method: 'GET', url: '/teams' }).body as TeamStanding[];
    const [first, second] = teams as [TeamStanding, TeamStanding];
    const body = [{ ...second, rank: 3 }, { ...first, rank: 5 }, ...teams.slice(2)];
    server.intercept = (name) => (name === 'GET /teams' ? { status: 200, body } : undefined);
    await openTeams();
    expect(rows('East').slice(0, 2)).toEqual([`/teams/${second.id}`, `/teams/${first.id}`]);
    expect(conference('East').getAllByRole('link')[0]).toHaveAccessibleName(/^Place 3 /);
  });

  it('searches both columns, keeps the real places and says where nothing matches', async () => {
    const { user } = await openTeams();
    await user.type(search(), 'or');
    expect(rows('East')).toEqual(['/teams/18', '/teams/28', '/teams/19', '/teams/30']);
    expect(conference('East').getAllByRole('link')[2]).toHaveAccessibleName(/^Place 6 Orlando/);
    expect(rows('West').length).toBeGreaterThan(0);

    await user.clear(search());
    await user.type(search(), 'ny');
    expect(rows('East')).toEqual(['/teams/18']);
    expect(conference('West').getByText('No match')).toBeInTheDocument();
    expect(conference('West').queryByRole('list')).not.toBeInTheDocument();
    expect(conference('East').queryByText('No match')).not.toBeInTheDocument();
  });

  const groups = (name: 'East' | 'West') =>
    conference(name)
      .queryAllByRole('heading', { level: 3 })
      .map((heading) => heading.textContent);
  const places = (name: string) =>
    within(screen.getByRole('list', { name }))
      .getAllByRole('link')
      .map((link) => Number(/\d+/.exec(link.textContent)?.[0]));

  it('divides each conference, with everyone who shares 10th in the play-in', async () => {
    await openTeams();
    for (const name of ['East', 'West'] as const) {
      expect(groups(name)).toEqual(['Playoffs', 'Play-in', 'Out']);
      expect(places(`${name} Playoffs`)).toEqual([1, 2, 3, 4, 5, 6]);
    }
    expect(places('East Play-in')).toEqual([7, 8, 8, 10]);
    expect(places('East Out')).toEqual([11, 12, 13, 14, 15]);
    // Dallas and Portland are both 11-18.
    expect(places('West Play-in')).toEqual([7, 8, 9, 10, 10]);
    expect(places('West Out')).toEqual([12, 13, 14, 15]);
  });

  it('shows only the dividers of groups with a match', async () => {
    const { user } = await openTeams();
    await user.type(search(), 'portland');
    expect(groups('West')).toEqual(['Play-in']);
    expect(places('West Play-in')).toEqual([10]);
    expect(groups('East')).toEqual([]);
    expect(conference('East').getByText('No match')).toBeInTheDocument();
  });

  it('has no dividers in a conference until one of its teams has played', async () => {
    const teams = server.send({ method: 'GET', url: '/teams' }).body as TeamStanding[];
    const unplayed = (team: TeamStanding) => ({ ...team, rank: 1, wins: 0, losses: 0 });
    let body = teams.map(unplayed);
    server.intercept = (name) => (name === 'GET /teams' ? { status: 200, body } : undefined);
    const start = await openTeams();
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
    expect(places('East')).toEqual(Array(15).fill(1));
    expect(places('West')).toEqual(Array(15).fill(1));
    expect(screen.queryByText(/play-in/)).not.toBeInTheDocument();
    start.unmount();

    // One team has lost. A search that hides it doesn't take the dividers away.
    body = body.map((team) => (team.id === '18' ? { ...team, rank: 15, losses: 1 } : team));
    await openTeams('/teams?q=boston');
    expect(groups('East')).toEqual(['Playoffs']);
  });

  it('says when nothing matches, and can retry a failure', async () => {
    server.intercept = (name) => (name === 'GET /teams' ? 'offline' : undefined);
    const { user } = openApp('/teams?q=zzz');
    await screen.findByRole('alert');
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/No team matches/)).toBeInTheDocument();
    expect(screen.queryByText('No match')).not.toBeInTheDocument();
  });

  it('loads the new order when the tab is shown again, and keeps the old one offline', async () => {
    await openTeams();
    const teams = server.send({ method: 'GET', url: '/teams' }).body as TeamStanding[];
    const [first, second] = teams as [TeamStanding, TeamStanding];
    const body = [{ ...second, rank: 1 }, { ...first, rank: 2 }, ...teams.slice(2)];
    server.intercept = (name) => (name === 'GET /teams' ? { status: 200, body } : undefined);

    isShown('hidden');
    await passTime(10 * 60_000);
    expect(server.count('GET /teams')).toBe(1);
    isShown('visible');
    await waitFor(() => expect(rows('East')[0]).toBe(`/teams/${second.id}`));
    expect(server.count('GET /teams')).toBe(2);

    server.intercept = () => 'offline';
    isShown('visible');
    expect(await screen.findByText(/This page may be out of date/)).toBeInTheDocument();
    expect(rows('East')).toHaveLength(15);
  });

  it('shows the plain list for a backend without standings', async () => {
    const teams = server.send({ method: 'GET', url: '/teams' }).body as TeamStanding[];
    const body = teams.map(({ id, abbreviation, name, logo_url }) => ({
      id,
      abbreviation,
      name,
      logo_url,
    }));
    server.intercept = (name) => (name === 'GET /teams' ? { status: 200, body } : undefined);
    const { user } = openApp('/teams');
    const list = within(await screen.findByRole('list'));
    expect(list.getAllByRole('link')).toHaveLength(30);
    expect(screen.queryByRole('heading', { name: 'East' })).not.toBeInTheDocument();
    expect(screen.queryByText(/winning percentage/)).not.toBeInTheDocument();
    await user.type(search(), 'ny');
    expect(list.getByRole('link', { name: 'New York Knicks' })).toBeInTheDocument();
  });
});

describe('a team', () => {
  it('shows the record, the overview and each availability in words', async () => {
    openApp(WARRIORS);
    expect(await screen.findByText('Record 15-15')).toBeInTheDocument();
    expect(screen.getByText('3 out, 1 questionable, 1 unknown')).toBeInTheDocument();

    expect(await findRow('Marcus Vale')).toHaveTextContent('Available');
    expect(await findRow('Konstantinos')).toHaveTextContent(
      /Questionable.*Left hamstring tightness.*Expected back Dec 26, 2026 \(estimate\)/,
    );
    expect(await findRow('Sam Idowu')).toHaveTextContent('Out');
    // A cell of the player's row with a heading, but no part of the link to the player.
    const row = within(await findRow('Sam Idowu'));
    expect(row.getAllByRole('cell').at(-1)).toHaveTextContent(/^Out/);
    expect(row.getByRole('link')).toHaveAccessibleName(/^Sam Idowu ?#23$/);
    expect(screen.getAllByRole('columnheader').at(-1)).toHaveTextContent('Availability');
    expect(await findRow('Owen Tran')).toHaveTextContent('Unknown');
    expect(screen.getByText(/^Injuries updated Dec 25/)).toBeInTheDocument();
    expect(screen.queryByText(/more than 24 hours old/)).not.toBeInTheDocument();
  });

  it('tells "0" from "00" and copes with a missing number or position', async () => {
    openApp(WARRIORS);
    expect(await findRow('Marcus Vale')).toHaveTextContent('#0 G');
    expect(await findRow('Konstantinos')).toHaveTextContent('#00 F');
    expect(await findRow('Owen Tran')).not.toHaveTextContent(/#|null/);
  });

  it('never shows missing stats as zeros', async () => {
    openApp(WARRIORS);
    const noGames = await findRow('Desmond Bright');
    expect(noGames).toHaveTextContent('No games yet');
    expect(noGames).not.toHaveTextContent('0.0');
    const oneGame = await findRow('Will Hart');
    expect(within(oneGame).getAllByText('No attempts')).toHaveLength(3);
    // A real zero stays a zero.
    expect(oneGame).toHaveTextContent('0.0');
  });

  it('sorts by a stat, turns the order around and tells assistive technology', async () => {
    const { user } = openApp(WARRIORS);
    await findRow('Marcus Vale');
    expect(screen.getByRole('columnheader', { name: /PTS/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    await user.click(sortButton(/REB/));
    const rebounds = screen.getByRole('columnheader', { name: /REB/ });
    expect(rebounds).toHaveAttribute('aria-sort', 'descending');
    expect(screen.getByRole('columnheader', { name: /PTS/ })).not.toHaveAttribute('aria-sort');
    const highest = names()[0];

    await user.click(sortButton(/REB/));
    expect(rebounds).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getByText('Sorted by rebounds, lowest first.')).toBeInTheDocument();
    expect(names()[0]).not.toBe(highest);
    expect(names().at(-1)).toBe('Desmond Bright');
  });

  it('filters to players who are out or questionable', async () => {
    const { user } = openApp(WARRIORS);
    await findRow('Marcus Vale');
    await user.click(screen.getByRole('checkbox', { name: 'Only out or questionable' }));
    expect(names()).toEqual([
      'Konstantinos Papadimitropoulos-Whitfield',
      'Theo Lindqvist',
      'Sam Idowu',
      'Pavel Zima',
    ]);
    expect(screen.getByText(/^4 of 11 players/)).toBeInTheDocument();
  });

  it('lets a phone switch to the other numbers', async () => {
    const { user } = openApp(WARRIORS);
    await findRow('Marcus Vale');
    expect(screen.getByRole('table')).toHaveAttribute('data-group', 'main');
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Averages to show' }),
      'Shooting percentages',
    );
    expect(screen.getByRole('table')).toHaveAttribute('data-group', 'shooting');
  });

  it('warns about an old injury report', async () => {
    openApp(NUGGETS);
    expect(await screen.findByText(/more than 24 hours old/)).toBeInTheDocument();
  });

  it('explains that no injury report has loaded', async () => {
    const { user } = openApp(MAVERICKS);
    expect(await screen.findByText(/No injury report has loaded/)).toBeInTheDocument();
    expect(screen.getByText('14 unknown')).toBeInTheDocument();
    expect(screen.queryByText('Available')).not.toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Only out or questionable' }));
    expect(screen.getByText(/we can't say who is out/)).toBeInTheDocument();
  });

  it("does not claim nobody has played when averages haven't loaded", async () => {
    openApp(TRAIL_BLAZERS);
    expect(await screen.findAllByText('Averages not loaded')).toHaveLength(14);
    expect(screen.queryByText('No games yet')).not.toBeInTheDocument();
  });

  it('handles an empty roster, an unknown team and a failure', async () => {
    const empty = openApp(SUNS);
    expect(await screen.findByRole('heading', { name: 'No roster yet' })).toBeInTheDocument();
    empty.unmount();

    const unknown = openApp('/teams/999');
    expect(
      await screen.findByRole('heading', { name: "We don't know that team" }),
    ).toBeInTheDocument();
    unknown.unmount();

    server.intercept = (name) => (name.startsWith('GET /teams') ? 'html' : undefined);
    const { user } = openApp(WARRIORS);
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await findRow('Marcus Vale');
  });

  it('refreshes availability without losing the sorting or the filter', async () => {
    const { user } = openApp(WARRIORS);
    await findRow('Marcus Vale');
    await user.click(sortButton(/AST/));
    await user.click(screen.getByRole('checkbox', { name: 'Only out or questionable' }));
    expect(screen.queryByText('Marcus Vale')).not.toBeInTheDocument();

    const page = server.send({ method: 'GET', url: WARRIORS }).body as TeamPage;
    const vale = page.players.find(({ name }) => name === 'Marcus Vale')!;
    vale.availability = { ...vale.availability, status: 'out' };
    server.intercept = (name) =>
      name === `GET ${WARRIORS}` ? { status: 200, body: page } : undefined;
    await passTime(5 * 60_000);

    expect(await findRow('Marcus Vale')).toHaveTextContent('Out');
    expect(screen.getByText('4 out, 1 questionable, 1 unknown')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /AST/ })).toHaveAttribute('aria-sort');
    expect(screen.getByRole('checkbox', { name: 'Only out or questionable' })).toBeChecked();

    server.intercept = () => 'offline';
    await passTime(5 * 60_000);
    expect(screen.getByText(/This page may be out of date/)).toBeInTheDocument();
    expect(screen.getByText('Marcus Vale')).toBeInTheDocument();
  });
});

describe('finding a player', () => {
  const search = () => screen.getByRole('searchbox', { name: 'Find a player' });

  it.each([
    ['vuceric', 'Dominik Vučerić'],
    ['VUČ dom', 'Dominik Vučerić'],
    ['rj darville', "R.J. D'Arville"],
    ['d’arville r.j.', "R.J. D'Arville"],
    ['okafor reyes', 'Jalen Okafor-Reyes'],
    ['okaforreyes', 'Jalen Okafor-Reyes'],
    ['okafor-rey', 'Jalen Okafor-Reyes'],
  ])('finds "%s"', async (query, name) => {
    const { user } = openApp(WARRIORS);
    await findRow('Marcus Vale');
    await user.type(search(), query);
    expect(names()).toEqual([name]);
    expect(screen.getByText(/^1 of 11 players/)).toBeInTheDocument();
  });

  it('works together with the filter and the sorting, and is kept in the address', async () => {
    const { user } = openApp(WARRIORS);
    await findRow('Marcus Vale');
    await user.type(search(), 'in');
    await user.click(sortButton(/REB/));
    expect(names()).toHaveLength(3);
    await user.click(screen.getByRole('checkbox', { name: 'Only out or questionable' }));
    expect(names()).toEqual(['Konstantinos Papadimitropoulos-Whitfield', 'Theo Lindqvist']);
    expect(screen.getByText('2 of 11 players. Sorted by rebounds, highest first.')).toBeVisible();
    expect(location()).toBe('/teams/9?q=in&sort=rebounds&show=injured');

    await user.click(screen.getByRole('link', { name: 'Sixth Man' }));
    await user.click(await screen.findByRole('link', { name: 'Back to Golden State Warriors' }));
    await findRow('Theo Lindqvist');
    expect(search()).toHaveValue('in');
    expect(names()).toHaveLength(2);
  });

  it('says when nobody matches and clears the search', async () => {
    const { user } = openApp(`${WARRIORS}?q=zzz`);
    expect(await screen.findByText('No player matches “zzz”.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(names()).toHaveLength(11);
    expect(search()).toHaveValue('');
    expect(search()).toHaveFocus();
    expect(location()).toBe(WARRIORS);
  });

  it('offers the whole team when only the filter hides the player', async () => {
    const { user } = openApp(`${WARRIORS}?q=vale&show=injured`);
    expect(
      await screen.findByText('No player out or questionable matches “vale”.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Search the whole team' }));
    expect(names()).toEqual(['Marcus Vale']);
  });

  it('shows everyone while there are no letters to look for', async () => {
    openApp(`${WARRIORS}?q=.`);
    await findRow('Marcus Vale');
    expect(names()).toHaveLength(11);
  });
});

describe('between a game and its teams', () => {
  it('goes to a team and back with the unlocked choice', async () => {
    const { user } = openApp('/games/n-1');
    const card = await findCard('Boston Celtics at Philadelphia 76ers');
    await user.click(card.getByRole('radio', { name: /Boston/ }));
    await user.click(card.getByRole('link', { name: 'Players & injuries, Philadelphia 76ers' }));
    await screen.findByRole('heading', { name: 'Philadelphia 76ers' });
    // Sorting and searching must not lose the way back.
    await user.click(sortButton(/REB/));
    await user.type(screen.getByRole('searchbox'), 'a');

    expect(backLinks()).toEqual(['Back to BOS at PHI', 'All teams']);
    await user.click(screen.getByRole('link', { name: 'Back to BOS at PHI' }));
    const again = await findCard('Boston Celtics at Philadelphia 76ers');
    expect(location()).toBe('/games/n-1');
    expect(again.getByRole('radio', { name: /Boston/ })).toBeChecked();
    expect(server.game('n-1').pick).toBeNull();
  });

  it('keeps choosing a team and opening its page apart', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard(LAKERS_WARRIORS);
    for (const link of card.getAllByRole('link')) {
      expect(link.closest('label, button')).toBeNull();
    }
    await user.click(card.getByText('Los Angeles Lakers', { selector: 'label *' }));
    expect(card.getByRole('radio', { name: /Lakers/ })).toBeChecked();
    expect(location()).toBe('/games/t-scheduled');

    await user.click(card.getByRole('link', { name: 'Players & injuries, Golden State Warriors' }));
    await user.click(await screen.findByRole('link', { name: 'Back to LAL at GS' }));
    expect(await screen.findByRole('radio', { name: /Lakers/ })).toBeChecked();
  });

  it.each(['t-scheduled', 't-live-picked', 't-final', 't-postponed', 't-cancelled'])(
    'links both teams on %s',
    async (id) => {
      openApp(`/games/${id}`);
      const card = within(await screen.findByRole('article'));
      const { away, home } = server.game(id);
      const links = [away, home].map(({ name }) =>
        card.getByRole('link', { name: `Players & injuries, ${name}` }),
      );
      expect(links.map((link) => link.getAttribute('href'))).toEqual([
        `/teams/${away.id}`,
        `/teams/${home.id}`,
      ]);
    },
  );
});
