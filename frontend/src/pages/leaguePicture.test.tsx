import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { League, Standings } from '../api/types';
import { makeSmallPicture } from '../lib/leaguePicture';
import { location, openApp, startServer, type TestServer } from '../test/harness';

const PATH = '/api/leagues/1/picture?v=5f2c';
const SMALL = 'data:image/jpeg;base64,c21hbGw=';
const PUT = 'PUT /leagues/1/picture';

let server: TestServer;
const drawImage = vi.fn();
const decode = vi.fn();

// The test browser can't draw. The end-to-end test does all of this for real.
beforeEach(() => {
  server = startServer();
  server.logIn();
  drawImage.mockReset();
  decode.mockReset().mockResolvedValue({ width: 4000, height: 3000, close: () => {} });
  vi.stubGlobal('createImageBitmap', decode);
  const context = { fillRect: () => {}, drawImage } as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(SMALL);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['small'], { type: 'image/jpeg' })),
  );
});
afterEach(() => vi.useRealTimers());

const photo = new File(['a photo'], 'us.jpg', { type: 'image/jpeg' });
const refusal = (status: number, code: string) => ({ status, body: { code, message: 'Refused.' } });
const ADD = 'Add league picture';
const EDIT = 'Edit league picture';
const MANAGE = 'Manage the league';
const onCircle = (name: string) => screen.getByRole('button', { name });
const dialog = () => within(screen.getByRole('dialog', { name: 'League picture' }));
const button = (name: string) => dialog().getByRole('button', { name });
const isClosed = () => expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
const said = () => document.querySelector('.hero [role=status]');
const images = () =>
  [...document.querySelectorAll('.league-badge img')].map((image) => image.getAttribute('src'));
const openLeague = async () => {
  const view = openApp('/leagues/1');
  await screen.findByRole('heading', { level: 1, name: 'Friday night hoops' });
  return view;
};
/** Presses a button that asks for a photo, and chooses one. */
const choose = async (
  user: ReturnType<typeof openApp>['user'],
  press: HTMLElement,
  file = photo,
) => {
  const inputs: HTMLInputElement[] = [];
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
    this: HTMLInputElement,
  ) {
    inputs.push(this);
  });
  await user.click(press);
  click.mockRestore();
  expect(inputs).toHaveLength(1);
  expect(inputs[0]).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
  fireEvent.change(inputs[0]!, { target: { files: [file] } });
};
const openWithChosen = async () => {
  const view = await openLeague();
  await choose(view.user, onCircle(ADD));
  await dialog().findByRole('button', { name: 'Save picture' });
  return view;
};
/** The league has a picture already. */
const openWithPicture = async () => {
  server.send({ method: 'PUT', url: '/leagues/1/picture', body: SMALL });
  return openLeague();
};
/** What the server says about league 1, with changes. */
const answerWith = (change: (league: League) => object) => {
  const list = server.send({ method: 'GET', url: '/leagues' }).body as League[];
  const table = server.send({ method: 'GET', url: '/leagues/1/standings' }).body as Standings;
  server.intercept = (name) => {
    if (name === 'GET /leagues') return { status: 200, body: list.map(change) };
    if (name === 'GET /leagues/1/standings') {
      return { status: 200, body: { ...table, league: change(table.league) } };
    }
    return undefined;
  };
};

describe('the picture', () => {
  it.each(['/leagues', '/leagues/1'])('covers the letters on %s, as decoration', async (url) => {
    answerWith((league) => ({ ...league, picture_url: league.id === 1 ? PATH : null }));
    openApp(url);
    await waitFor(() => expect(new Set(images())).toEqual(new Set([PATH])));
    const image = document.querySelector('.league-badge img')!;
    expect(image).toHaveAttribute('alt', '');
    const badge = image.closest('.league-badge')!;
    expect(badge).toHaveAttribute('aria-hidden', 'true');
    // They show until it has loaded, and again when it can't.
    expect(badge).toHaveTextContent('FN');
    fireEvent.error(image);
    expect(badge.querySelector('img')).toBeNull();
    expect(badge).toHaveTextContent('FN');
  });

  it('is letters, and cannot be added, with a backend that does not know pictures', async () => {
    answerWith((league) => ({ ...league, picture_url: undefined }));
    await openLeague();
    expect(document.querySelector('.league-badge')).toHaveTextContent('FN');
    expect(images()).toEqual([]);
    expect(screen.queryByRole('button', { name: /league picture/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: MANAGE }));
    expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /picture/ })).not.toBeInTheDocument();
  });

  it('is only for the manager to change', async () => {
    openApp('/leagues/2');
    await screen.findByRole('button', { name: 'Leave league' });
    expect(screen.queryByRole('button', { name: /league picture/ })).not.toBeInTheDocument();
  });
});

describe('looking at the picture', () => {
  const SHOW = 'Show the picture of Friday night hoops';
  const large = () => screen.getByRole('dialog', { name: 'Friday night hoops' });

  it('shows it large, and closes with the X, with the focus on the picture again', async () => {
    const { user } = await openWithPicture();
    await user.click(onCircle(SHOW));
    expect(large().querySelector('img')).toHaveAttribute('src', SMALL);
    expect(within(large()).getByRole('heading')).toHaveFocus();
    await user.click(within(large()).getByRole('button', { name: 'Close' }));
    isClosed();
    expect(onCircle(SHOW)).toHaveFocus();
  });

  it('works with the keyboard alone', async () => {
    const { user } = await openWithPicture();
    onCircle(SHOW).focus();
    await user.keyboard('{Enter}');
    expect(large()).toBeInTheDocument();
    await user.tab();
    await user.keyboard('{Enter}');
    isClosed();
    expect(onCircle(SHOW)).toHaveFocus();
  });

  it('shows the letters when it does not load', async () => {
    const { user } = await openWithPicture();
    await user.click(onCircle(SHOW));
    fireEvent.error(large().querySelector('img')!);
    expect(large().querySelector('img')).toBeNull();
    expect(large().querySelector('.league-badge')).toHaveTextContent('FN');
  });

  it('is for everybody in the league', async () => {
    answerWith((league) => ({ ...league, is_manager: false, picture_url: PATH }));
    const { user } = await openLeague();
    expect(screen.queryByRole('button', { name: EDIT })).not.toBeInTheDocument();
    await user.click(onCircle(SHOW));
    expect(large().querySelector('img')).toHaveAttribute('src', PATH);
  });

  it('is apart from the pencil', async () => {
    const { user } = await openWithPicture();
    expect(onCircle(SHOW)).not.toContainElement(onCircle(EDIT));
    expect(onCircle(EDIT)).not.toContainElement(onCircle(SHOW));
    await user.click(onCircle(EDIT));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(button('Change picture')).toBeInTheDocument();
  });

  it('has no button for letters', async () => {
    await openLeague();
    expect(onCircle(ADD)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Show the picture/ })).not.toBeInTheDocument();
  });
});

describe('changing the picture', () => {
  it('+ shows the photo first, then saves it, and becomes a pencil', async () => {
    const { user } = await openWithChosen();
    expect(dialog().getByText(/^This is how everybody/)).toBeInTheDocument();
    expect(images()).toEqual([SMALL]);
    expect(button('Save picture')).toHaveFocus();
    expect(server.count(PUT)).toBe(0);

    await user.click(button('Save picture'));
    await waitFor(isClosed);
    expect(said()).toHaveTextContent('Saved. Everybody in the league sees the new picture.');
    expect(images()).toEqual([SMALL]);
    expect(onCircle(EDIT)).toHaveFocus();
    expect(screen.queryByRole('button', { name: ADD })).not.toBeInTheDocument();
  });

  it('the pencil removes the picture, and becomes a +', async () => {
    const { user } = await openWithPicture();
    await user.click(onCircle(EDIT));
    expect(button('Change picture')).toHaveFocus();
    expect(
      dialog()
        .getAllByRole('button')
        .map((one) => one.textContent),
    ).toEqual(['', 'Change picture', 'Remove picture']);
    // In the header and, larger, in the window.
    expect(images()).toEqual([SMALL, SMALL]);
    await user.click(button('Remove picture'));
    await waitFor(isClosed);
    expect(said()).toHaveTextContent('Removed. The league has its letters again.');
    expect(images()).toEqual([]);
    expect(onCircle(ADD)).toHaveFocus();
  });

  it('the pencil changes the picture in the same window', async () => {
    const { user } = await openWithPicture();
    await user.click(onCircle(EDIT));
    await choose(user, button('Change picture'));
    await user.click(await dialog().findByRole('button', { name: 'Save picture' }));
    await waitFor(isClosed);
    expect(server.count(PUT)).toBe(1);
    expect(onCircle(EDIT)).toHaveFocus();
  });

  it('can be added and removed from the managing window too, one window at a time', async () => {
    const { user } = await openLeague();
    const manage = screen.getByRole('button', { name: MANAGE });
    await user.click(manage);
    await choose(user, screen.getByRole('button', { name: 'Add a picture' }));
    await user.click(await dialog().findByRole('button', { name: 'Save picture' }));
    await waitFor(isClosed);
    expect(said()).toHaveTextContent('Saved.');
    expect(manage).toHaveFocus();

    await user.click(manage);
    await user.click(screen.getByRole('button', { name: 'Change or remove picture' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await user.click(button('Remove picture'));
    await waitFor(isClosed);
    expect(images()).toEqual([]);
    expect(manage).toHaveFocus();
  });

  it.each(['Cancel', 'Close'])('forgets the photo on %s', async (name) => {
    const { user } = await openWithChosen();
    await user.click(button(name));
    isClosed();
    expect(images()).toEqual([]);
    expect(onCircle(ADD)).toHaveFocus();
    expect(said()).toBeEmptyDOMElement();
    expect(server.count(PUT)).toBe(0);
  });

  it('sends once, and stays open meanwhile', async () => {
    await openWithChosen();
    let answer = (_: { status: number; body: object }) => {};
    server.intercept = (name) =>
      name === PUT ? new Promise((resolve) => (answer = resolve)) : undefined;
    fireEvent.click(button('Save picture'));
    fireEvent.click(await dialog().findByRole('button', { name: 'Saving…' }));
    fireEvent.click(button('Cancel'));
    fireEvent.click(button('Close'));
    expect(fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))).toBe(
      false,
    );
    await waitFor(() => expect(server.count(PUT)).toBe(1));
    answer({ status: 500, body: {} });
    expect(await dialog().findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(server.count(PUT)).toBe(1);
  });

  it('says that a file is no picture, or too large, and offers another one', async () => {
    const { user } = await openLeague();
    decode.mockRejectedValueOnce(new DOMException('no', 'InvalidStateError'));
    await choose(user, onCircle(ADD));
    expect(await dialog().findByRole('alert')).toHaveTextContent(
      "We can't read this as a picture.",
    );
    expect(button('Choose another photo')).toHaveFocus();
    expect(dialog().queryByRole('button', { name: 'Remove picture' })).not.toBeInTheDocument();

    const large = new File(['x'], 'large.jpg', { type: 'image/jpeg' });
    Object.defineProperty(large, 'size', { value: 25 * 1024 * 1024 + 1 });
    await choose(user, button('Choose another photo'), large);
    expect(await dialog().findByText(/larger than 25 MB/)).toHaveRole('alert');
    expect(server.count(PUT)).toBe(0);

    await choose(user, button('Choose another photo'));
    expect(await dialog().findByRole('button', { name: 'Save picture' })).toHaveFocus();
    expect(dialog().queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    ['bad_picture', refusal(400, 'bad_picture'), /can't read this picture/],
    ['picture_too_large', refusal(413, 'picture_too_large'), /too large/],
  ])('asks for another photo after %s', async (_, answer, message) => {
    const { user } = await openWithChosen();
    server.intercept = (name) => (name === PUT ? answer : undefined);
    await user.click(button('Save picture'));
    expect(await dialog().findByRole('alert')).toHaveTextContent(message);
    expect(button('Choose another photo')).toHaveFocus();
    expect(images()).toEqual([]);
  });

  it('keeps the photo for another try when the server is away', async () => {
    const { user } = await openWithChosen();
    server.intercept = (name) => (name === PUT ? 'offline' : undefined);
    await user.click(button('Save picture'));
    expect(await dialog().findByRole('alert')).toHaveTextContent("Can't reach the server");
    server.intercept = null;
    await user.click(button('Save picture'));
    await waitFor(isClosed);
    expect(said()).toHaveTextContent('Saved.');
  });

  it('says that I am no longer the manager', async () => {
    const { user } = await openWithChosen();
    server.intercept = (name) => (name === PUT ? refusal(403, 'not_manager') : undefined);
    await user.click(button('Save picture'));
    await waitFor(isClosed);
    expect(said()).toHaveTextContent("You don't manage this league now");
    expect(said()).toHaveFocus();
  });

  it('goes to my leagues when this one is gone', async () => {
    const { user } = await openWithChosen();
    server.intercept = (name) => (name === PUT ? refusal(404, 'not_found') : undefined);
    await user.click(button('Save picture'));
    expect(await screen.findByText(/was already gone from your leagues/)).toBeInTheDocument();
    expect(location()).toBe('/leagues');
  });
});

it.each([
  [4000, 3000, [500, 0, 3000, 3000, 0, 0, 640, 640]],
  [300, 500, [0, 100, 300, 300, 0, 0, 300, 300]],
])(
  'takes the middle of %i by %i pixels, and never makes it larger',
  async (width, height, draw) => {
    decode.mockResolvedValue({ width, height, close: () => {} });
    await makeSmallPicture(photo);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), ...draw);
  },
);
