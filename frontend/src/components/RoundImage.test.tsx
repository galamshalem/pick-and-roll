import { fireEvent, render, screen } from '@testing-library/react';
import type { Player, TeamSummary } from '../api/types';
import { findBox, findCard, openApp, startServer } from '../test/harness';
import { PlayerPhoto, TeamLogo } from './RoundImage';

const team: TeamSummary = {
  id: '18',
  abbreviation: 'NY',
  name: 'New York Knicks',
  logo_url: 'https://images.test/ny.png',
};
const image = (container: HTMLElement) => container.querySelector('img');

it('loads without telling the image host where it is used, in a size known beforehand', () => {
  const { container, rerender } = render(<TeamLogo team={team} />);
  const logo = image(container)!;
  expect(logo).toHaveAttribute('src', team.logo_url);
  expect(logo).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(logo).toHaveAttribute('width', '96');
  expect(logo).toHaveAttribute('height', '96');
  expect(logo).toHaveAttribute('loading', 'lazy');
  rerender(<TeamLogo team={team} lazy={false} />);
  expect(image(container)).toHaveAttribute('loading', 'eager');
});

it('shows the abbreviation after an error, and tries a new address', () => {
  const { container, rerender } = render(<TeamLogo team={team} />);
  fireEvent.error(image(container)!);
  expect(image(container)).toBeNull();
  expect(container).toHaveTextContent('NY');

  rerender(<TeamLogo team={{ ...team }} />);
  expect(image(container)).toBeNull();

  rerender(<TeamLogo team={{ ...team, logo_url: 'https://images.test/ny-2.png' }} />);
  expect(image(container)).toHaveAttribute('src', 'https://images.test/ny-2.png');
  expect(container).toHaveTextContent('');
});

it.each([
  ['Karl-Anthony Towns', 'KT'],
  ['Marcus Vale Jones', 'MJ'],
  ['Nene', 'N'],
])('shows the initials of %s when there is no photo', (name, expected) => {
  const player = { name, photo_url: 'https://images.test/none.png' } as Player;
  const { container } = render(<PlayerPhoto player={player} />);
  fireEvent.error(image(container)!);
  expect(container.textContent).toBe(expected);
});

describe('in the app', () => {
  beforeEach(() => void startServer().logIn());
  afterEach(() => vi.useRealTimers());

  const breakImages = () => {
    document.querySelectorAll('img').forEach((img) => fireEvent.error(img));
    expect(document.querySelector('img')).toBeNull();
  };

  it('reads every name once, with and without images', async () => {
    openApp('/teams/9');
    const row = () => screen.getByRole('rowheader', { name: /Marcus Vale/ });
    await screen.findByRole('rowheader', { name: /Marcus Vale/ });
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(row()).toHaveAccessibleName(/^Marcus Vale\s*#0 G$/);
    breakImages();
    expect(row()).toHaveAccessibleName(/^Marcus Vale\s*#0 G$/);
    expect(screen.getByRole('heading', { level: 1 })).toHaveAccessibleName('Golden State Warriors');
  });

  it('keeps boxes, cards and links readable without images', async () => {
    const day = openApp('/');
    await findBox('Utah Jazz', 'Minnesota Timberwolves');
    breakImages();
    expect(await findBox('Utah Jazz', 'Minnesota Timberwolves')).toBeInTheDocument();
    day.unmount();

    const { unmount } = openApp('/games/t-scheduled');
    const card = await findCard('Los Angeles Lakers at Golden State Warriors');
    breakImages();
    expect(
      card.getByRole('radio', { name: /^Los Angeles Lakers\s*Record:\s*17-12$/ }),
    ).toBeEnabled();
    expect(
      card.getByRole('link', { name: 'Players & injuries, Los Angeles Lakers' }),
    ).toBeInTheDocument();
    unmount();

    openApp('/teams');
    await screen.findByRole('link', { name: /Utah Jazz/ });
    breakImages();
    expect(screen.getByRole('link', { name: /Utah Jazz/ })).toBeInTheDocument();
  });

  it('says on every page that the project is not connected to the NBA', async () => {
    openApp('/');
    expect(await screen.findByRole('contentinfo')).toHaveTextContent('Not connected to the NBA');
  });
});
