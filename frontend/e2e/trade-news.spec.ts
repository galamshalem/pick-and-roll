import type { Page } from '@playwright/test';
import { expect, signUp, test } from './helpers.ts';

const team = (id: string, name: string, abbreviation: string) => ({
  id,
  name,
  abbreviation,
  logo_url: '',
});
const TEAMS = [team('4', 'Chicago Bulls', 'CHI'), team('9', 'Golden State Warriors', 'GS')];
/** Long enough to scroll. The sample data has no trades, so the answer is made here. */
const NEWS = [3, 2, 1].map((id) => ({
  id,
  version: 4 - id,
  found_at: `2026-12-2${id}T18:00:00Z`,
  teams: TEAMS,
  moves: [0, 1, 2, 3].map((n) => ({
    player_id: `${id}-${n}`,
    name: n ? `Player Number ${id}${n}` : 'Konstantinos Papadimitropoulos-Whitfield',
    photo_url: '',
    position: 'G',
    from_team_id: n < 2 ? '9' : '4',
    to_team_id: n < 2 ? '4' : '9',
  })),
  with_draft_picks: true,
  with_cash: false,
}));

async function serveNews(page: Page) {
  const closed: unknown[] = [];
  let trades: typeof NEWS = [];
  await page.route('**/api/trades/news', (route) => route.fulfill({ json: { trades } }));
  await page.route('**/api/trades/news/close', (route) => {
    closed.push(route.request().postDataJSON());
    trades = [];
    return route.fulfill({ status: 204 });
  });
  return { closed, bring: () => (trades = NEWS) };
}

for (const [width, height] of [
  [1280, 800],
  [320, 640],
] as const) {
  test(`only the X closes Trade news, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const server = await serveNews(page);
    await signUp(page, `trade_reader_${width}`);
    const news = page.getByRole('dialog', { name: 'Trade news' });
    const cross = news.getByRole('button', { name: 'Close' });
    await page.goto('/teams');
    await expect(page.getByRole('region', { name: 'East' })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    // Somewhere down the page, on a link.
    const link = page.getByRole('region', { name: 'West' }).getByRole('link').last();
    await link.focus();
    const place = () =>
      link.evaluate((one) => {
        const { x, y, width } = one.getBoundingClientRect();
        return [x, y, width, scrollY];
      });
    const before = await place();
    server.bring();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(news.getByRole('heading', { name: 'Trade news' })).toBeFocused();
    expect(await place()).toEqual(before);

    for (const key of ['Enter', 'Space', 'Escape', 'Escape', 'Escape']) {
      await page.keyboard.press(key);
    }
    await page.mouse.click(3, 3);
    await page.mouse.click(width - 20, height - 3);
    await expect(news).toBeVisible();

    // The X stays at the end of long news, and nothing is wider than the window.
    await news.getByText(/^Found by comparing/).scrollIntoViewIfNeeded();
    expect(await news.evaluate((one) => one.scrollTop)).toBeGreaterThan(0);
    await expect(cross).toBeInViewport({ ratio: 1 });
    expect(await news.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0);
    expect(server.closed).toEqual([]);

    await news.getByRole('heading', { name: 'Trade news' }).focus();
    await page.keyboard.press('Tab');
    await expect(cross).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(link).toBeFocused();
    expect(await place()).toEqual(before);
    const trades = [3, 2, 1].map((id) => ({ id, version: 4 - id }));
    await expect.poll(() => server.closed).toEqual([{ trades }]);

    // The second press of a double click on the X is not for the page under it.
    server.bring();
    await page.reload();
    await expect(news).toBeVisible();
    await page.evaluate(() => {
      addEventListener('click', ({ target }) => {
        if (!(target as Element).closest('.modal-close')) document.title = 'Pressed the page';
      });
    });
    await cross.dblclick();
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(page).toHaveURL('/teams');
    await expect(page).not.toHaveTitle(/^Pressed/);
    await page.getByRole('link', { name: 'Leagues' }).click();
    await expect(page).toHaveURL('/leagues');
    await page.goto('/teams');

    await page.reload();
    await expect(page.getByRole('region', { name: 'East' })).toBeVisible();
    await page.waitForTimeout(1500);
    await expect(news).toHaveCount(0);
  });
}
