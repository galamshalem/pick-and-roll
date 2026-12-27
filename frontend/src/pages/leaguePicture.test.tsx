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
const group = () => within(screen.getByRole('group', { name: 'League picture' }));
const input = (name: string) => group().getByLabelText(name);
const button = (name: string) => group().getByRole('button', { name });
const images = () =>
  [...document.querySelectorAll('.league-badge img')].map((image) => image.getAttribute('src'));
const openLeague = async () => {
  const view = openApp('/leagues/1');
  await screen.findByRole('heading', { level: 1, name: 'Friday night hoops' });
  return view;
};
const openWithChosen = async () => {
  const view = await openLeague();
  await view.user.upload(input('Add picture'), photo);
  await group().findByRole('button', { name: 'Save picture' });
  return view;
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
    expect(screen.queryByRole('group', { name: 'League picture' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Rename' })).toBeInTheDocument();
  });

  it('is only for the manager to change', async () => {
    openApp('/leagues/2');
    await screen.findByRole('button', { name: 'Leave league' });
    expect(screen.queryByRole('group', { name: 'League picture' })).not.toBeInTheDocument();
  });
});

describe('changing the picture', () => {
  it('shows it first, then saves it everywhere and says so', async () => {
    const { user } = await openWithChosen();
    expect(group().getByText('This is how it will look.')).toBeInTheDocument();
    expect(images()).toEqual([SMALL]);
    expect(button('Save picture')).toHaveFocus();
    expect(server.count(PUT)).toBe(0);

    await user.click(button('Save picture'));
    expect(await group().findByText(/^Saved\. Everybody/)).toHaveRole('status');
    // In the header and here.
    expect(images()).toEqual([SMALL, SMALL]);
    expect(input('Change picture')).toHaveFocus();

    await user.click(button('Remove picture'));
    expect(await group().findByText(/^Removed\./)).toHaveRole('status');
    expect(images()).toEqual([]);
    expect(input('Add picture')).toHaveFocus();
    expect(group().queryByRole('button')).not.toBeInTheDocument();
  });

  it('forgets the picture on Cancel', async () => {
    const { user } = await openWithChosen();
    await user.click(button('Cancel'));
    expect(images()).toEqual([]);
    expect(input('Add picture')).toHaveFocus();
    expect(server.count(PUT)).toBe(0);
  });

  it('sends once', async () => {
    await openWithChosen();
    let answer = (_: { status: number; body: object }) => {};
    server.intercept = (name) =>
      name === PUT ? new Promise((resolve) => (answer = resolve)) : undefined;
    fireEvent.click(button('Save picture'));
    fireEvent.click(await group().findByRole('button', { name: 'Saving…' }));
    fireEvent.click(button('Cancel'));
    await waitFor(() => expect(server.count(PUT)).toBe(1));
    answer(refusal(400, 'bad_picture'));
    expect(await group().findByRole('alert')).toHaveTextContent("can't read this picture");
    expect(server.count(PUT)).toBe(1);
  });

  it('says that a file is no picture, or too large, and sends nothing', async () => {
    const { user } = await openLeague();
    decode.mockRejectedValue(new DOMException('no', 'InvalidStateError'));
    await user.upload(input('Add picture'), photo);
    expect(await group().findByRole('alert')).toHaveTextContent("We can't read this as a picture.");

    const large = new File(['x'], 'large.jpg', { type: 'image/jpeg' });
    Object.defineProperty(large, 'size', { value: 25 * 1024 * 1024 + 1 });
    await user.upload(input('Add picture'), large);
    expect(await group().findByText(/larger than 25 MB/)).toHaveRole('alert');
    expect(server.count(PUT)).toBe(0);
  });

  it.each([
    ['bad_picture', refusal(400, 'bad_picture'), /can't read this picture/],
    ['picture_too_large', refusal(413, 'picture_too_large'), /too large/],
    ['a server that is away', 'offline' as const, /Can't reach the server/],
  ])('explains %s, and keeps the picture for another try', async (_, answer, message) => {
    const { user } = await openWithChosen();
    server.intercept = (name) => (name === PUT ? answer : undefined);
    await user.click(button('Save picture'));
    expect(await group().findByRole('alert')).toHaveTextContent(message);
    server.intercept = null;
    await user.click(button('Save picture'));
    await group().findByText(/^Saved\./);
    expect(group().queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says that I am no longer the manager', async () => {
    const { user } = await openWithChosen();
    server.intercept = (name) => (name === PUT ? refusal(403, 'not_manager') : undefined);
    await user.click(button('Save picture'));
    expect(await screen.findByText(/You don't manage this league now/)).toHaveFocus();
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
  [4000, 3000, [500, 0, 3000, 3000, 0, 0, 512, 512]],
  [300, 500, [0, 100, 300, 300, 0, 0, 300, 300]],
])(
  'takes the middle of %i by %i pixels, and never makes it larger',
  async (width, height, draw) => {
    decode.mockResolvedValue({ width, height, close: () => {} });
    await makeSmallPicture(photo);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), ...draw);
  },
);
