import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Availability, PlayerPage } from '../api/types';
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

const STAR = '/players/GS-1';
const TRADED = '/players/GS-4';
const UNSAID = '/players/GS-8';
const NO_CAREER = '/players/GS-10';
const ROOKIE = '/players/GS-11';

const title = (name: string) => screen.findByRole('heading', { level: 1, name });
const region = (name: string) => within(screen.getByRole('region', { name }));
const fact = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
const seasonTable = () => within(region('Season by season').getByRole('table'));
const rowTexts = () =>
  seasonTable()
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...row.children].slice(0, 3).map((cell) => cell.textContent));

describe('the page', () => {
  it('shows who it is, the facts, titles, awards and teams', async () => {
    openApp(STAR);
    await title('Marcus Vale');
    expect(screen.getByText('#0 G')).toBeInTheDocument();
    expect(screen.getByText('Available')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Golden State Warriors' })).toHaveAttribute(
      'href',
      '/teams/9',
    );
    expect(fact('Joined the NBA')).toBe('2006');
    expect(fact('Seasons played')).toBe('21');
    expect(fact('Draft')).toBe('2006, round 1, pick 2 (SEA)');
    expect(fact('Age')).toBe('39');
    expect(fact('Height')).toBe(`6'9" (206 cm)`);
    expect(fact('Weight')).toBe('250 lb (113 kg)');
    expect(fact('Born in')).toBe('Akron, OH');

    const honours = region('Titles and awards');
    expect(honours.getByRole('heading', { name: '4x NBA champion' })).toBeInTheDocument();
    const [titles, awards] = honours.getAllByRole('list');
    const items = (list: HTMLElement) =>
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent);
    expect(items(titles!)).toEqual([
      '2017-18 Golden State Warriors',
      '2016-17 Golden State Warriors',
      '2014-15 Golden State Warriors',
      '2011-12 Miami Heat',
    ]);
    expect(items(awards!)).toContain('4x MVP 2015-16, 2012-13, 2011-12, 2009-10');
    expect(items(awards!)).toContain('Rookie of the Year 2006-07');
    // Seasons in a row are one piece, and two in a row stay two.
    expect(items(awards!)).toContain('18x All-Star 2008-09 to 2025-26');
    expect(items(awards!)).toContain('10x All-NBA 1st Team 2023-24, 2009-10 to 2017-18');
    expect(honours.getByText(/played for the champion in the playoffs/)).toHaveTextContent(
      'All-Star counts every time the player was chosen',
    );

    expect(honours.queryByText('College awards')).not.toBeInTheDocument();

    const teams = region('Teams').getAllByRole('listitem');
    expect(teams[0]).toHaveTextContent('Golden State Warriors 2022-now, 2014-2018');
    // It has no logo, so its initials stand in.
    const seattle = within(teams.at(-1)!).getByRole('link');
    expect(seattle).toHaveAttribute('href', '/teams/25');
    await waitFor(() =>
      expect(seattle).toHaveTextContent(
        'SSSeattle SuperSonics now Oklahoma City Thunder 2006-2008',
      ),
    );
    expect(screen.getAllByText(/^now /)).toHaveLength(1);
    expect(teams.at(-1)!.querySelector('img')).toBeNull();
  });

  it.each([
    [
      STAR,
      'Marcus Vale',
      [
        "NBA's all-time leading scorer 43,890 points",
        '4th all-time in assists 11,942 assists',
        '6th all-time in 3-pointers made 2,650 made',
        '10th all-time in rebounds 13,105 rebounds',
      ],
    ],
    // Two players with the same total have the same place.
    ['/players/GS-2', /./, ['2nd all-time in 3-pointers made 3,480 made']],
    [TRADED, /./, ['2nd all-time in 3-pointers made 3,480 made']],
    // Not a part of the career, which is missing here.
    [NO_CAREER, 'Pavel Zima', ['All-time leader in 3-pointers made 4,339 made']],
  ])('shows the all-time places beside the name: %s', async (path, name, expected) => {
    openApp(path);
    const heading = await screen.findByRole('heading', { level: 1, name });
    const list = screen.getByRole('list', { name: 'All-time places' });
    expect(heading.closest('.player-title')).toContainElement(list);
    const items = within(list).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual(expected);
    expect(screen.getByText('Counts the regular season only.')).toBeInTheDocument();
  });

  it('shows the nicknames under the name, and nothing for most players', async () => {
    const { unmount } = openApp(STAR);
    const heading = await title('Marcus Vale');
    expect(heading.nextElementSibling).toHaveTextContent(
      'Known as “The Conductor”, “Showtime Vale”',
    );
    unmount();
    openApp(ROOKIE);
    expect((await title('Desmond Bright')).nextElementSibling).toBeNull();
  });

  it('says how long he is out, between the reason and the expected return', async () => {
    const { unmount } = openApp('/players/GS-3');
    await title('Theo Lindqvist');
    const texts = () =>
      [...document.querySelector('.player-status')!.children].map((one) => one.textContent);
    expect(texts()).toEqual([
      'Out',
      'Right knee surgery',
      'Missed 15 games since Nov 25',
      'Last played Nov 23',
      'Expected back Mar 10, 2027 (estimate)',
      expect.stringMatching(/^Status changed /),
    ]);
    unmount();
    openApp(NO_CAREER);
    await title('Pavel Zima');
    expect(texts()[2]).toBe("Missed 30 games, hasn't played this season");
    expect(document.body).not.toHaveTextContent(/ since |Last played/);
  });

  it('works with a server that does not send the new fields yet', async () => {
    server.intercept = (name) => {
      if (name !== `GET ${STAR}`) return undefined;
      const page = server.send({ method: 'GET', url: STAR }).body as Partial<PlayerPage>;
      delete page.nicknames;
      delete (page.availability as Partial<Availability>).absence;
      delete page.roster_status;
      for (const team of page.career!.teams) delete (team as Partial<typeof team>).team_id;
      return { status: 200, body: page };
    };
    openApp(STAR);
    await title('Marcus Vale');
    expect(region('Teams').getAllByRole('listitem')).toHaveLength(4);
    expect(region('Teams').queryByRole('link')).not.toBeInTheDocument();
    expect(server.count('GET /teams')).toBe(0);
  });

  it('keeps the page of a retired player, with a sign for the team and the availability', async () => {
    openApp('/players/FREE-1');
    await title('Anton Brask');
    const top = within(document.querySelector<HTMLElement>('.player-title')!);
    expect(top.getByText('Retired')).toBeInTheDocument();
    expect(top.getByText('C', { exact: true })).toBeInTheDocument();
    expect(top.queryByRole('link')).not.toBeInTheDocument();
    expect(document.querySelector('.availability')).toBeNull();
    expect(top.getByText('“The Lighthouse”')).toBeInTheDocument();
    expect(top.getByRole('listitem')).toHaveTextContent('All-time leader in rebounds 17,012');
    expect(region('Titles and awards').getByText('11x All-Star')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/-now|null/);
    const teams = region('Teams').getAllByRole('link');
    expect(teams.map((link) => link.getAttribute('href'))).toEqual([
      '/teams/24',
      '/teams/4',
      '/teams/25',
    ]);
    expect(backLinks()).toEqual(['Back to all teams']);
  });

  it('shows somebody without a team, a number and a career', async () => {
    openApp('/players/FREE-2');
    const heading = await title('Milo Ferrand');
    const now = document.querySelector('.player-now')!;
    expect(heading.closest('.player-title')).toContainElement(now as HTMLElement);
    expect(now.textContent).toBe('Not on a team');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says nothing about all time for everybody else', async () => {
    openApp(ROOKIE);
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('list', { name: 'All-time places' })).not.toBeInTheDocument();
    expect(screen.queryByText(/regular season only/)).not.toBeInTheDocument();
    expect(region('Titles and awards').getByText(/A title counts/)).not.toHaveTextContent(
      'All-Star',
    );
  });

  it('shows the initials when the photo does not load', async () => {
    openApp('/players/GS-3');
    await title('Theo Lindqvist');
    fireEvent.error(document.querySelector('.player-title img')!);
    expect(document.querySelector('.player-title .round')).toHaveTextContent('TL');
  });

  it('switches the whole career and the seasons between regular season and playoffs', async () => {
    const { user } = openApp(STAR);
    await title('Marcus Vale');
    expect(screen.getByRole('radio', { name: 'Regular season' })).toBeChecked();
    const career = () => within(screen.getByRole('table', { name: /^Career/ }));
    const player = server.send({ method: 'GET', url: STAR }).body as PlayerPage;
    const { regular_season, playoffs } = player.career!;
    expect(career().getByRole('row', { name: /^Points/ })).toHaveTextContent(
      `Points${regular_season.averages!.points.toFixed(1)}${regular_season.totals!.points.toLocaleString('en-US')}`,
    );
    expect(rowTexts()).toHaveLength(21);

    await user.click(screen.getByRole('radio', { name: 'Playoffs' }));
    expect(screen.getByRole('table', { name: 'Career, playoffs' })).toBeInTheDocument();
    expect(career().getByRole('row', { name: /^Points/ })).toHaveTextContent(
      `Points${playoffs.averages!.points.toFixed(1)}`,
    );
    expect(rowTexts()).toHaveLength(8);
    expect(rowTexts()[0]).toEqual(['2023-24', 'GS', '29.7']);
  });

  it('shows a season with two teams as a whole, with a row for each team under it', async () => {
    openApp(TRADED);
    await title('Jalen Okafor-Reyes');
    expect(rowTexts().slice(0, 5)).toEqual([
      ['2026-27', 'GS', '12.2'],
      ['2025-26', '2 teams', '12.0'],
      ['2025-26 Played in Golden State', 'GS', '13.8'],
      ['2025-26 Played in Sacramento', 'SAC', '10.6'],
      ['2024-25', 'SAC', '9.9'],
    ]);
    expect(screen.getByText('No NBA titles.')).toBeInTheDocument();
    expect(seasonTable().getByRole('columnheader', { name: 'points' })).toBeInTheDocument();
    expect(seasonTable().getAllByRole('rowheader')).toHaveLength(6);
    // The keyboard can reach the box that scrolls.
    expect(screen.getByRole('region', { name: 'Season by season' })).toHaveAttribute(
      'tabindex',
      '0',
    );
  });

  it('keeps college awards apart from the NBA ones', async () => {
    const both = openApp(TRADED);
    await title('Jalen Okafor-Reyes');
    const lists = () =>
      region('Titles and awards')
        .getAllByRole('list')
        .map((list) => list.textContent);
    expect(lists()).toEqual(['All-Rookie 2nd Team 2023-24', 'Wooden Award 2022-23']);
    expect(screen.getByRole('heading', { name: 'College awards' })).toBeInTheDocument();
    both.unmount();

    // Only college awards: he still has nothing from the NBA.
    const page = server.send({ method: 'GET', url: TRADED }).body as PlayerPage;
    page.career!.awards = page.career!.awards.filter(({ college }) => college);
    server.intercept = (name) =>
      name === `GET ${TRADED}` ? { status: 200, body: page } : undefined;
    openApp(TRADED);
    await title('Jalen Okafor-Reyes');
    expect(screen.getByText('No NBA titles or awards.')).toBeInTheDocument();
    expect(lists()).toEqual(['Wooden Award 2022-23']);
  });

  it('shows a team without years when they are not known', async () => {
    const page = server.send({ method: 'GET', url: TRADED }).body as PlayerPage;
    page.career!.teams[1]!.periods = [];
    server.intercept = (name) =>
      name === `GET ${TRADED}` ? { status: 200, body: page } : undefined;
    openApp(TRADED);
    await title('Jalen Okafor-Reyes');
    const teams = region('Teams').getAllByRole('listitem');
    expect(teams.map((team) => team.textContent)).toEqual([
      'Golden State Warriors 2025-now',
      'Sacramento Kings',
    ]);
  });

  it('is honest about what is not known', async () => {
    openApp(UNSAID);
    await title("R.J. D'Arville");
    for (const label of ['Age', 'Height', 'Weight', 'Born in']) {
      expect(fact(label)).toBe('Not known');
    }
    expect(fact('Draft')).toBe('None listed');
    expect(document.body).not.toHaveTextContent(/null|NaN|undefined/);
  });

  it('shows a rookie without games in words, not zeros', async () => {
    const { user } = openApp(ROOKIE);
    await title('Desmond Bright');
    expect(fact('Joined the NBA')).toBe('No NBA game');
    expect(fact('Seasons played')).toBe('0');
    expect(screen.getByText('No NBA titles or awards.')).toBeInTheDocument();
    expect(screen.getByText('No NBA games for a team.')).toBeInTheDocument();
    expect(screen.getByText('No regular-season games.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Playoffs' }));
    expect(screen.getByText('No playoff games.')).toBeInTheDocument();
  });
});

describe('waiting and failing', () => {
  it('says that a first visit can take a while, and does not start it again', async () => {
    let answer: (response: { status: number; body: unknown }) => void = () => {};
    const body = server.send({ method: 'GET', url: STAR }).body;
    server.intercept = (name) =>
      name === `GET ${STAR}` ? new Promise((resolve) => (answer = resolve)) : undefined;
    openApp(STAR);
    expect(await screen.findByText(/first visit can take a few seconds/)).toBeInTheDocument();
    await waitFor(() => expect(server.count(`GET ${STAR}`)).toBe(1));
    fireEvent(document, new Event('visibilitychange'));
    expect(server.count(`GET ${STAR}`)).toBe(1);
    answer({ status: 200, body });
    await title('Marcus Vale');
  });

  it('shows what it knows without a career, and can try again', async () => {
    const { user } = openApp(NO_CAREER);
    await title('Pavel Zima');
    expect(screen.getByText('Illness')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Stats' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(server.count(`GET ${NO_CAREER}`)).toBe(2));
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();

    const known = server.send({ method: 'GET', url: NO_CAREER }).body as PlayerPage;
    const { career } = server.send({ method: 'GET', url: ROOKIE }).body as PlayerPage;
    server.intercept = (name) =>
      name === `GET ${NO_CAREER}` ? { status: 200, body: { ...known, career } } : undefined;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Stats' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    // The button is gone, so the focus moved to what replaced it.
    await waitFor(() => expect(document.querySelector('.player-page')).toHaveFocus());
  });

  it('knows no such player, and can retry a failure', async () => {
    const unknown = openApp('/players/999');
    await title("We don't know that player");
    expect(backLinks()).toEqual(['Vote']);
    unknown.unmount();

    server.intercept = (name) => (name === `GET ${STAR}` ? 'offline' : undefined);
    const { user } = openApp(STAR);
    await screen.findByRole('alert');
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await title('Marcus Vale');
  });
});

describe('the way there and back', () => {
  const playerLink = (name: string) => screen.findByRole('link', { name: new RegExp(`^${name}`) });

  it('has one link for the photo and the name of each player', async () => {
    openApp('/teams/9');
    const link = await playerLink('Marcus Vale');
    expect(link).toHaveAttribute('href', STAR);
    expect(link.querySelector('img')).not.toBeNull();
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('link').length)).toEqual(Array(11).fill(1));
  });

  it('goes from a game to a team to a player and back, to the same row and search', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard('Los Angeles Lakers at Golden State Warriors');
    await user.click(card.getByRole('link', { name: 'Players & injuries, Golden State Warriors' }));
    await user.type(await screen.findByRole('searchbox', { name: 'Find a player' }), 'vale');
    await user.click(await playerLink('Marcus Vale'));
    await title('Marcus Vale');
    expect(backLinks()).toEqual(['Back to Golden State Warriors']);

    await user.click(screen.getByRole('link', { name: 'Back to Golden State Warriors' }));
    await waitFor(async () => expect(await playerLink('Marcus Vale')).toHaveFocus());
    expect(location()).toBe('/teams/9?q=vale');
    expect(screen.getByRole('searchbox', { name: 'Find a player' })).toHaveValue('vale');
    expect(backLinks()[0]).toBe('Back to LAL at GS');
  });

  it("returns to the player with the browser's Back button too", async () => {
    const { user } = openApp('/teams/9');
    await user.click(await playerLink('Sam Idowu'));
    await title('Sam Idowu');
    goBack();
    await waitFor(async () => expect(await playerLink('Sam Idowu')).toHaveFocus());
  });

  it('goes from a team of the past back to the player, with one arrow on each page', async () => {
    const { user } = openApp('/games/t-scheduled');
    const card = await findCard('Los Angeles Lakers at Golden State Warriors');
    await user.click(card.getByRole('link', { name: 'Players & injuries, Golden State Warriors' }));
    await user.click(await playerLink('Marcus Vale'));
    await title('Marcus Vale');
    await user.click(screen.getByRole('link', { name: /Miami Heat/ }));
    await title('Miami Heat');
    expect(backLinks()).toEqual(['Back to Marcus Vale']);

    // On to another player and one of his teams, and all the way back.
    const [other] = screen.getAllByRole('rowheader');
    const next = within(other!).getByRole('link');
    const name = next.querySelector('.player-name')!.textContent;
    await user.click(next);
    await title(name);
    expect(backLinks()).toEqual(['Back to Miami Heat']);
    await user.click(screen.getByRole('link', { name: 'Miami Heat' }));
    await title('Miami Heat');
    expect(backLinks()).toEqual([`Back to ${name}`]);

    for (const [link, heading] of [
      [`Back to ${name}`, name],
      ['Back to Miami Heat', 'Miami Heat'],
      ['Back to Marcus Vale', 'Marcus Vale'],
    ] as const) {
      await user.click(screen.getByRole('link', { name: link }));
      await title(heading);
    }
    await waitFor(() => expect(screen.getByRole('link', { name: /Miami Heat/ })).toHaveFocus());
    await user.click(screen.getByRole('link', { name: 'Back to Golden State Warriors' }));
    await title('Golden State Warriors');
    expect(backLinks()[0]).toBe('Back to LAL at GS');
  });

  it("returns to the same team with the browser's Back button", async () => {
    const { user } = openApp(STAR);
    await title('Marcus Vale');
    await user.click(screen.getByRole('link', { name: /Seattle SuperSonics/ }));
    await title('Oklahoma City Thunder');
    goBack();
    await title('Marcus Vale');
    await waitFor(() =>
      expect(screen.getByRole('link', { name: /Seattle SuperSonics/ })).toHaveFocus(),
    );
  });

  it('goes from a team of a retired player back to him, and on to the search', async () => {
    const { user } = openApp('/teams?player=brask');
    await user.click(await playerLink('Anton Brask'));
    await title('Anton Brask');
    await user.click(screen.getByRole('link', { name: /Chicago Bulls/ }));
    await title('Chicago Bulls');
    expect(backLinks()).toEqual(['Back to Anton Brask']);
    await user.click(screen.getByRole('link', { name: 'Back to Anton Brask' }));
    await title('Anton Brask');
    expect(backLinks()).toEqual(['Back to all teams']);
    await user.click(screen.getByRole('link', { name: 'Back to all teams' }));
    await waitFor(async () => expect(await playerLink('Anton Brask')).toHaveFocus());
    expect(location()).toBe('/teams?player=brask');
  });

  it('leads to the team when it was opened directly', async () => {
    const { user } = openApp(STAR);
    await title('Marcus Vale');
    expect(backLinks()).toEqual(['Back to Golden State Warriors']);
    await user.click(screen.getByRole('link', { name: 'Back to Golden State Warriors' }));
    await waitFor(async () => expect(await playerLink('Marcus Vale')).toHaveFocus());
  });
});
