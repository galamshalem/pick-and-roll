import type { Page } from '@playwright/test';
import { expect, signUp, test } from './helpers.ts';

const LEAGUE = 'Friends who really like basketball a lot, season 1'; // 50 characters
// As long as usernames can be.
const CREATOR = 'creator_WWWWWWWWWWWW';
const FRIEND = 'friend_of_a_creator_';

test('two friends share a league and see the same table', async ({ page, otherBrowser }) => {
  for (const one of [page, otherBrowser]) await one.setViewportSize({ width: 320, height: 720 });
  await signUp(page, CREATOR);
  await page.getByRole('link', { name: 'Leagues' }).click();
  await expect(page.getByRole('heading', { name: "You aren't in a league yet" })).toBeVisible();
  await expectNoOverflow(page);
  await page.getByLabel('League name').fill(LEAGUE);
  await page.getByRole('button', { name: 'Create league' }).click();
  await expect(page.getByRole('heading', { level: 1, name: LEAGUE })).toBeVisible();
  const code = await page
    .getByRole('region', { name: 'Invite friends' })
    .locator('code')
    .innerText();
  expect(code).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);

  await signUp(otherBrowser, FRIEND);
  await otherBrowser.getByRole('link', { name: 'Leagues' }).click();
  await otherBrowser.getByLabel('Code').fill('wrong222');
  await otherBrowser.getByRole('button', { name: 'Join league' }).click();
  await expect(otherBrowser.getByText('No league has this code.')).toBeVisible();
  await otherBrowser.getByLabel('Code').fill(code.toLowerCase());
  await otherBrowser.getByRole('button', { name: 'Join league' }).click();
  await expect(otherBrowser.getByRole('heading', { level: 1, name: LEAGUE })).toBeVisible();

  // The creator's page was open all the time.
  await page.reload();
  for (const [one, me] of [
    [page, CREATOR],
    [otherBrowser, FRIEND],
  ] as const) {
    const table = one.getByRole('table', { name: 'Table' });
    await expect(table.getByRole('rowheader')).toHaveCount(3);
    for (const name of [CREATOR, FRIEND, 'Sixth Man']) {
      await expect(table.getByRole('rowheader', { name })).toBeVisible();
    }
    await expect(table.getByRole('rowheader', { name: `${me} You` })).toBeVisible();
    await expect(one.getByText('No game has counted yet.')).toBeVisible();
    await expectNoOverflow(one);
  }

  await page.getByRole('link', { name: 'Back to Leagues' }).click();
  const row = page.getByRole('link', { name: `${LEAGUE} 2 people` });
  await expect(row).toBeFocused();
  await expectNoOverflow(page);
});

async function expectNoOverflow(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  const outside = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    // The floor cuts off what sticks out, so look for that as well as for a scroll bar.
    return [...document.querySelectorAll('html, header *, main, main *, footer')]
      .filter((element) => !element.closest('.visually-hidden, svg'))
      .filter((element) => {
        const { left, right } = element.getBoundingClientRect();
        return (
          right > width + 0.5 ||
          left < -0.5 ||
          (element === document.documentElement && element.scrollWidth > width)
        );
      })
      .map((element) => `${element.tagName}.${element.className}`);
  });
  expect(outside).toEqual([]);
}
