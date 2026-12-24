import {
  apiGame,
  boxOf,
  expect,
  lockPick,
  openDay,
  openGame,
  signUp,
  test,
  type Matchup,
} from './helpers.ts';

// The day after tomorrow, and not used by the other test.
const GAME: Matchup = {
  id: '401910204',
  away: 'Minnesota Timberwolves',
  home: 'Golden State Warriors',
};

test("a pick, and the bot's answer to it, are only for the user who made it", async ({ page }) => {
  await signUp(page, 'first_user');
  await openDay(page, 2);
  await openGame(page, GAME);
  await lockPick(page, GAME.home);
  expect((await apiGame(page, GAME)).bot).not.toBeNull();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL('/login');

  await signUp(page, 'second_user');
  await page.getByRole('link', { name: 'My picks' }).click();
  await expect(page.getByRole('heading', { name: 'No picks yet' })).toBeVisible();
  await openDay(page, 2);
  await expect(boxOf(page, GAME)).toContainText('Not picked');
  await openGame(page, GAME);
  await expect(page.getByRole('radio')).toHaveCount(2);
  await expect(page.getByRole('region', { name: "The Sixth Man's pick" })).toHaveCount(0);
  expect(await apiGame(page, GAME)).toMatchObject({ pick: null, bot: null });
});

test('no page is wider than a 320px phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signUp(page, 'phone_user');
  await openDay(page, 2);
  await expectNoOverflow(page.getByRole('list', { name: 'Games' }));

  await openGame(page, GAME);
  const card = page.getByRole('article');
  await expectNoOverflow(card);
  await expect(page.getByRole('button', { name: 'Lock in' })).toBeInViewport({ ratio: 1 });
  await card.getByRole('link', { name: `Players & injuries, ${GAME.away}` }).click();
  await expectNoOverflow(page.getByRole('table'));
  const firstPlayer = page.getByRole('row').nth(1);
  await expect(firstPlayer.getByRole('cell').last()).toBeInViewport({ ratio: 1 });
  await page.getByRole('link', { name: 'Back to MIN at GS' }).click();
  await expect(card).toBeVisible();
  await lockPick(page, GAME.away);
  await expectNoOverflow(card);
  // Without the internet the letters stand in for the logo.
  await expect(card.locator('.round-fallback').first()).toHaveText('MIN');

  await page.getByRole('link', { name: 'My picks' }).click();
  await expectNoOverflow(page.getByRole('listitem').filter({ hasText: `You picked ${GAME.away}` }));

  await expect(page.getByRole('heading', { level: 1, name: 'My picks' })).toBeInViewport();
  await expect(page.getByRole('listitem').filter({ hasText: 'You picked' })).toBeInViewport({
    ratio: 1,
  });

  await page.goto('/teams/16');
  await expectNoOverflow(page.getByRole('table'));
  await page.getByRole('link', { name: 'Sixth Man' }).click();
  await expectNoOverflow(page.getByRole('heading', { level: 1, name: 'The Sixth Man' }));
  // The report itself, and not a message that it failed to load.
  await expectNoOverflow(page.getByRole('list', { name: 'Correct picks' }));

  async function expectNoOverflow(content: ReturnType<typeof page.locator>) {
    await expect(content).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() => {
        const width = document.documentElement.clientWidth;
        // The floor cuts off what sticks out, so look for that as well as for a scroll bar.
        const outside = [...document.querySelectorAll('header *, main, main *, footer')]
          .filter((element) => !element.closest('.visually-hidden, svg'))
          .filter((element) => {
            const { left, right } = element.getBoundingClientRect();
            return right > width + 0.5 || left < -0.5;
          })
          .map((element) => `${element.tagName}.${element.className}`);
        return { page: document.documentElement.scrollWidth - width, outside };
      }),
    ).toEqual({ page: 0, outside: [] });
  }
});
