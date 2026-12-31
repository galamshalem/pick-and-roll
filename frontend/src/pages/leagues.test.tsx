import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { Game, League, PicksPage, Standings } from '../api/types';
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

const HOOPS = '/leagues/1';
const NEW_LEAGUE = '/leagues/2';
const LONG_NAME = 'The Very Serious Office Championship of Winter 26!';
const refusal = (status: number, code: string) => ({ status, body: { code, message: 'Refused.' } });
const nameBox = () => screen.getByRole('textbox', { name: 'League name' });
const codeBox = () => screen.getByRole('textbox', { name: 'Code' });
const plus = () => screen.findByRole('button', { name: 'Create or join a league' });
const addDialog = () => screen.getByRole('dialog', { name: 'Create or join a league' });
/** Opens the window behind the +, on one of its two forms. */
const openForm = async (choice: 'Create a league' | 'Join a league') => {
  const view = openApp('/leagues');
  await view.user.click(await plus());
  await view.user.click(screen.getByRole('radio', { name: choice }));
  return view;
};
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
      `TV${LONG_NAME} 2 people`,
      'FNFriday night hoops 4 people',
    ]);
    // The picture is no part of the name of the link.
    expect(list.getByRole('link', { name: 'Friday night hoops 4 people' })).toHaveAttribute(
      'href',
      '/leagues/1',
    );
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(backLinks()).toEqual(['Vote']);
  });

  it('explains what a league is to somebody without one', async () => {
    server.signUp();
    openApp('/leagues');
    expect(
      await screen.findByRole('heading', { name: "You aren't in a league yet" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/A league is a table for you and your friends/)).toBeInTheDocument();
    expect(screen.getByText(/above to create one/)).toHaveTextContent('Press +');
    expect(screen.queryByRole('list', { name: 'My leagues' })).not.toBeInTheDocument();
  });

  it('keeps the + when the list fails, and can try again', async () => {
    server.intercept = (name) => (name === 'GET /leagues' ? 'html' : undefined);
    const { user } = openApp('/leagues');
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(await plus()).toBeInTheDocument();
    server.intercept = null;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('list', { name: 'My leagues' })).toBeInTheDocument();
  });
});

describe('the + button', () => {
  it('opens on Create, and returns the focus when it closes', async () => {
    const { user } = openApp('/leagues');
    // Also before the list has loaded.
    await user.click(await plus());
    expect(screen.getByRole('radio', { name: 'Create a league' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Create a league' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await plus()).toHaveFocus();
  });

  it('keeps what was typed in one form while the other is open', async () => {
    const { user } = await openForm('Create a league');
    await user.type(nameBox(), 'Half a name');
    await user.click(screen.getByRole('radio', { name: 'Join a league' }));
    await user.type(codeBox(), 'abcd');
    await user.click(screen.getByRole('radio', { name: 'Create a league' }));
    expect(nameBox()).toHaveValue('Half a name');
    expect(screen.queryByRole('textbox', { name: 'Code' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Join a league' }));
    expect(codeBox()).toHaveValue('abcd');
  });

  it('closes on a press outside, but not on one that started inside', async () => {
    await openForm('Create a league');
    const outside = { clientX: 500, clientY: 500 };
    fireEvent.mouseDown(nameBox());
    fireEvent.click(addDialog(), outside);
    expect(addDialog()).toBeInTheDocument();
    fireEvent.mouseDown(addDialog(), outside);
    fireEvent.click(addDialog(), outside);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await plus()).toHaveFocus();
  });

  it('stays open while it sends', async () => {
    let answer: (response: { status: number; body: unknown }) => void = () => {};
    server.intercept = (name) =>
      name === 'POST /leagues' ? new Promise((resolve) => (answer = resolve)) : undefined;
    const { user } = await openForm('Create a league');
    await user.type(nameBox(), 'Slow league');
    await user.click(screen.getByRole('button', { name: 'Create league' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.mouseDown(addDialog(), { clientX: 500, clientY: 500 });
    fireEvent.click(addDialog(), { clientX: 500, clientY: 500 });
    const escape = new Event('cancel', { cancelable: true });
    fireEvent(addDialog(), escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(screen.getByRole('radio', { name: 'Join a league' })).toBeDisabled();
    answer({ status: 500, body: {} });
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('creating a league', () => {
  it('opens the new league with me, the bot and a code', async () => {
    server.signUp();
    const { user } = await openForm('Create a league');
    await user.type(nameBox(), '  Dunk club ');
    await user.click(screen.getByRole('button', { name: 'Create league' }));
    await title('Dunk club');
    expect(location()).toBe('/leagues/3');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('1 of 20 people and the Sixth Man')).toBeInTheDocument();
    expect(rows().map(([place, name, points]) => [place, name, points])).toEqual([
      ['1', 'rookie You', '0'],
      ['1', 'Sixth Man', '0'],
    ]);
    expect(document.querySelector('code')?.textContent).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
  });

  it('checks the name first, counting an emoji as one character', async () => {
    const { user } = await openForm('Create a league');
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
    const { user } = await openForm('Create a league');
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
    const { user } = await openForm('Join a league');
    await user.type(codeBox(), code);
    await user.click(screen.getByRole('button', { name: 'Join league' }));
  };

  it('opens the league, however the code is typed', async () => {
    server.signUp();
    await join(' frda-y hps');
    await title('Friday night hoops');
    expect(screen.getByText('5 of 20 people and the Sixth Man')).toBeInTheDocument();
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

  it('says how long to wait after too many wrong codes, and keeps the code', async () => {
    const body = { invite_code: 'WRQNGCDE' };
    for (let n = 0; n < 20; n += 1) server.send({ method: 'POST', url: '/leagues/join', body });
    await join('FRDAYHPS');
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 60 minutes.');
    expect(codeBox()).toHaveValue('FRDAYHPS');
    expect(screen.getByRole('button', { name: 'Join league' })).toHaveAttribute(
      'aria-disabled',
      'false',
    );
  });

  it('wants a code before it asks the server', async () => {
    const { user } = await openForm('Join a league');
    await user.click(screen.getByRole('button', { name: 'Join league' }));
    expect(codeBox()).toHaveAccessibleDescription('Enter the code a friend sent you.');
    expect(server.count('POST /leagues/join')).toBe(0);
  });

  it('says that a league is full', async () => {
    await join('PACKED22');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This league is full. A league has room for 20 people.',
    );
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
      'Everybody starts at 0, the Sixth Man too: only games that start after the league was created count.',
    );
    expect(screen.getByText(/^Created Dec 13, 2026, /)).toBeInTheDocument();
    expect(screen.queryByText(/No finished picks yet/)).not.toBeInTheDocument();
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

  it('starts at 0 for everybody, whatever was picked and won before', async () => {
    const { points } = server.send({ method: 'GET', url: '/me/picks' }).body as PicksPage;
    expect(points).toBeGreaterThan(0);
    openApp(NEW_LEAGUE);
    await title(LONG_NAME);
    expect(screen.getByText(/No finished picks yet/)).toBeInTheDocument();
    expect(rows()).toEqual(
      ['BuzzerBeater_Tamir99', 'demo You', 'Sixth Man'].map((name) => [
        '1',
        name,
        '0',
        '0',
        '–No finished picks',
      ]),
    );
  });

  it('counts a game that starts after the league was created, also when picked before', async () => {
    server.signUp();
    server.send({ method: 'POST', url: '/games/t-soon/pick', body: { side: 'away' } });
    server.send({ method: 'POST', url: '/leagues', body: { name: 'Dunk club' } });
    vi.setSystemTime(Date.now() + 10 * 60_000);
    openApp('/leagues/3');
    await title('Dunk club');
    expect(rows()).toEqual([
      ['1', 'rookie You', '15', '1', '100%'],
      ['2', 'Sixth Man', '0', '1', '0%'],
    ]);
    expect(screen.queryByText(/No finished picks yet/)).not.toBeInTheDocument();
  });

  it('copies the code, and helps by hand when the clipboard is refused', async () => {
    const { user } = openApp(HOOPS);
    await title('Friday night hoops');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenCalledWith('FRDAYHPS');
    const copied = await screen.findByText(/^Copied\./);
    expect(copied.closest('[role="status"]')).toBeInTheDocument();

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

describe('managing a league', () => {
  const NAME = 'Friday night hoops';
  const page = within(document.body);
  const manageButton = () => screen.getByRole('button', { name: 'Manage the league' });
  const manage = () => within(screen.getByRole('dialog', { name: 'Manage the league' }));
  /** Opens the window of a league that I manage. */
  const openManage = () => {
    fireEvent.click(manageButton());
    return manage();
  };
  const dialog = () => within(screen.getByRole('alertdialog'));
  const press = (scope: ReturnType<typeof within>, name: string) =>
    fireEvent.click(scope.getByRole('button', { name }));
  const openLeague = async (url = HOOPS, name = NAME) => {
    const view = openApp(url);
    await title(name);
    return view;
  };

  it('renames it at once, in the title and the table page, and says so', async () => {
    const { user } = await openLeague();
    openManage();
    expect(screen.getByRole('heading', { name: 'Manage the league' })).toHaveFocus();
    const renamed = () => within(nameBox().closest('form')!).getByRole('status');
    const box = nameBox();
    expect(box).toHaveValue(NAME);
    await user.clear(box);
    await user.click(manage().getByRole('button', { name: 'Rename' }));
    expect(box).toHaveAccessibleDescription('Give the league a name.');
    expect(server.count('PATCH /leagues/1')).toBe(0);

    await user.type(box, '  Sunday hoops ');
    await user.click(manage().getByRole('button', { name: 'Rename' }));
    await title('Sunday hoops');
    expect(document.title).toBe('Sunday hoops | Pick & Roll');
    expect(renamed()).toHaveTextContent('Saved. Everybody sees the new name.');
    expect(box).toHaveValue('Sunday hoops');
    await user.type(box, '!');
    expect(renamed()).toBeEmptyDOMElement();
    press(manage(), 'Close');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(manageButton()).toHaveFocus();
  });

  it('offers only leaving to somebody who does not manage it', async () => {
    await openLeague(NEW_LEAGUE, LONG_NAME);
    expect(screen.queryByRole('button', { name: /manage|rename|delete/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    press(page, 'Leave league');
    expect(dialog().getByText(/You can come back with the code/)).toHaveTextContent('NEWSTART');
    expect(dialog().queryByText(/will manage/)).not.toBeInTheDocument();
  });

  it('leaves after a confirmation, and Back does not return to it', async () => {
    const { user } = openApp('/leagues');
    await user.click(await screen.findByRole('link', { name: /^Friday night hoops/ }));
    await title(NAME);
    press(page, 'Leave league');
    const asked = screen.getByRole('alertdialog', { name: `Leave “${NAME}”?` });
    expect(asked).toHaveAccessibleDescription(
      /come back with the code FRDAYHPS.*longest after you will manage.*picks and points stay/,
    );
    expect(dialog().getByRole('button', { name: 'Cancel' })).toHaveFocus();
    press(dialog(), 'Leave league');

    await title('Leagues');
    await waitFor(() => expect(screen.getByText(`You left “${NAME}”.`)).toHaveFocus());
    const list = within(await screen.findByRole('list', { name: 'My leagues' }));
    expect(list.getAllByRole('link')).toHaveLength(1);
    goBack();
    expect(location()).toBe('/leagues');
    expect(screen.queryByText(`You left “${NAME}”.`)).not.toBeInTheDocument();
  });

  it('deletes after a confirmation that names it and counts the people', async () => {
    await openLeague();
    press(openManage(), 'Delete league');
    const asked = screen.getByRole('alertdialog', { name: `Delete “${NAME}”?` });
    expect(asked).toHaveAccessibleDescription(/for everybody in it: 4 people.*can't be undone/);
    press(dialog(), 'Delete for everybody');
    await waitFor(() => expect(screen.getByText(`“${NAME}” was deleted.`)).toHaveFocus());
    expect(server.send({ method: 'GET', url: `${HOOPS}/standings` }).status).toBe(404);
  });

  it('says that the last person who leaves deletes it', async () => {
    server.signUp();
    server.send({ method: 'POST', url: '/leagues', body: { name: 'Just me' } });
    await openLeague('/leagues/3', 'Just me');
    press(page, 'Leave league');
    expect(screen.getByRole('alertdialog')).toHaveAccessibleDescription(
      /only one in this league, so leaving deletes it/,
    );
    expect(dialog().queryByText(/come back/)).not.toBeInTheDocument();
    press(dialog(), 'Leave and delete');
    expect(await screen.findByText('You left “Just me”.')).toBeInTheDocument();
    expect(await screen.findByText("You aren't in a league yet")).toBeInTheDocument();
  });

  it('changes nothing on Cancel, and returns to the button', async () => {
    await openLeague();
    press(page, 'Leave league');
    press(dialog(), 'Cancel');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave league' })).toHaveFocus();

    press(openManage(), 'Delete league');
    // It took the place of the other window.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    press(dialog(), 'Cancel');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(manageButton()).toHaveFocus();
    expect(server.requests.filter((name) => !name.startsWith('GET'))).toEqual([]);
  });

  it('sends once, cannot be closed meanwhile, and keeps an error in the dialog', async () => {
    let answer: (response: { status: number; body: unknown }) => void = () => {};
    server.intercept = (name) =>
      name === 'DELETE /leagues/1' ? new Promise((resolve) => (answer = resolve)) : undefined;
    await openLeague();
    press(openManage(), 'Delete league');
    press(dialog(), 'Delete for everybody');
    press(dialog(), 'Deleting…');
    press(dialog(), 'Cancel');
    const escape = new Event('cancel', { cancelable: true });
    fireEvent(screen.getByRole('alertdialog'), escape);
    expect(escape.defaultPrevented).toBe(true);
    await waitFor(() => expect(server.count('DELETE /leagues/1')).toBe(1));
    answer({ status: 500, body: {} });
    expect(await dialog().findByRole('alert')).toHaveTextContent('Something went wrong');

    server.intercept = null;
    press(dialog(), 'Delete for everybody');
    expect(await screen.findByText(`“${NAME}” was deleted.`)).toBeInTheDocument();
  });

  it.each([
    ['Leave league', 'Leave league', 'POST /leagues/1/leave'],
    ['Delete league', 'Delete for everybody', 'DELETE /leagues/1'],
  ])('goes to my leagues when it is already gone: %s', async (button, confirm, request) => {
    server.intercept = (name) => (name === request ? refusal(404, 'not_found') : undefined);
    await openLeague();
    press(button === 'Delete league' ? openManage() : page, button);
    press(dialog(), confirm);
    expect(
      await screen.findByText(`“${NAME}” was already gone from your leagues.`),
    ).toBeInTheDocument();
    expect(location()).toBe('/leagues');
  });

  it.each(['rename', 'delete'])(
    'explains to %s that somebody else manages it now',
    async (what) => {
      const { user } = await openLeague();
      const body = standings(HOOPS);
      body.league.is_manager = false;
      // Opening the dialog loads the league again, so it changes only after that.
      if (what === 'delete') press(openManage(), 'Delete league');
      await waitFor(() =>
        expect(server.count('GET /leagues/1/standings')).toBe(what === 'delete' ? 2 : 1),
      );
      server.intercept = (name) => {
        if (name === 'GET /leagues/1/standings') return { status: 200, body };
        return name.startsWith('GET') ? undefined : refusal(403, 'not_manager');
      };
      if (what === 'delete') press(dialog(), 'Delete for everybody');
      else await user.click(openManage().getByRole('button', { name: 'Rename' }));
      const message = await screen.findByText(/^You don't manage this league now/);
      expect(message).toHaveFocus();
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Manage the league' })).not.toBeInTheDocument(),
      );
    },
  );

  it('keeps the window open while a new name is being saved, and shows a failure in it', async () => {
    let answer: (response: { status: number; body: unknown }) => void = () => {};
    server.intercept = (name) =>
      name === 'PATCH /leagues/1' ? new Promise((resolve) => (answer = resolve)) : undefined;
    await openLeague();
    press(openManage(), 'Rename');
    press(manage(), 'Close');
    press(manage(), 'Delete league');
    press(manage(), 'Add a picture');
    expect(manage().getByRole('button', { name: 'Saving…' })).toBeInTheDocument();
    await waitFor(() => expect(server.count('PATCH /leagues/1')).toBe(1));
    answer({ status: 500, body: {} });
    expect(await manage().findByRole('alert')).toHaveTextContent('Something went wrong');
  });

  it('keeps a place for the focus when somebody else manages it by the time I close', async () => {
    await openLeague();
    openManage();
    const body = standings(HOOPS);
    body.league.is_manager = false;
    server.intercept = (name) =>
      name === 'GET /leagues/1/standings' ? { status: 200, body } : undefined;
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Manage the league' })).not.toBeInTheDocument(),
    );
    press(manage(), 'Close');
    expect(document.body).not.toHaveFocus();
  });

  it('shows no old table when a refresh finds the league gone', async () => {
    await openLeague();
    server.intercept = (name) =>
      name.endsWith('/standings') ? refusal(404, 'not_found') : undefined;
    fireEvent(document, new Event('visibilitychange'));
    await title("We can't show this league");
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.queryByText(/out of date/)).not.toBeInTheDocument();
    expect(document.title).toBe('League | Pick & Roll');
  });

  it('does not pull me back when the answer comes after I went elsewhere', async () => {
    let answer: (response: { status: number; body: unknown }) => void = () => {};
    server.intercept = (name) =>
      name === 'POST /leagues/1/leave' ? new Promise((resolve) => (answer = resolve)) : undefined;
    const { user } = openApp('/teams');
    await user.click(await screen.findByRole('link', { name: 'Leagues' }));
    await user.click(await screen.findByRole('link', { name: /^Friday night hoops/ }));
    await title(NAME);
    press(page, 'Leave league');
    press(dialog(), 'Leave league');
    await waitFor(() => expect(server.count('POST /leagues/1/leave')).toBe(1));
    await user.click(screen.getByRole('link', { name: 'Teams', hidden: true }));
    answer({ status: 204, body: undefined });
    await passTime(50);
    expect(location()).toBe('/teams');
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

  it.each(['t-scheduled', 't-postponed', 't-cancelled'])(
    'are never asked for on %s',
    async (id) => {
      openApp(`/games/${id}`);
      await screen.findByRole('article');
      expect(screen.queryByRole('region', { name: "Friends' picks" })).not.toBeInTheDocument();
      expect(leagueRequests()).toEqual([]);
    },
  );

  it.each(['t-due', 't-delayed', 't-stopped'])(
    'are there on %s, which has reached its tip-off',
    async (id) => {
      openApp(`/games/${id}`);
      expect(await screen.findByRole('region', { name: "Friends' picks" })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    },
  );

  it.each([
    ['t-final', true],
    ['t-delayed', false],
  ])('go by the status when an older server does not say: %s', async (id, isShown) => {
    const game = { ...(server.send({ method: 'GET', url: `/games/${id}` }).body as Game) };
    const body = { ...game, revealed: undefined };
    server.intercept = (name) => (name === `GET /games/${id}` ? { status: 200, body } : undefined);
    openApp(`/games/${id}`);
    await screen.findByRole('article');
    await passTime(100);
    expect(leagueRequests().length > 0).toBe(isShown);
  });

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
