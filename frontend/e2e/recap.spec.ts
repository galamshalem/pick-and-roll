import { expect, signUp, test } from './helpers.ts';

/** The sample has the reports of the three days before its today, 21 to 23 December. */
for (const [width, height] of [
  [1280, 800],
  [768, 1024],
  [640, 320],
  [320, 640],
] as const) {
  test(`reads the recap of earlier days, a game and the way back, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await signUp(page, `recap_reader_${width}`);
    const menu = page.getByRole('navigation', { name: 'Main' });
    const day = page.locator('.hero-date');
    const cards = page.getByRole('list', { name: 'Games' }).getByRole('article');
    const back = page.getByRole('navigation', { name: 'Back' }).getByRole('link');
    const days = page.getByRole('navigation', { name: 'Game day' });
    const fits = async () => {
      await page.evaluate(() => document.fonts.ready);
      expect(
        await page.evaluate(() =>
          [...document.querySelectorAll('header *, main *')]
            .filter((one) => !one.closest('.visually-hidden, .day-words, svg'))
            .filter((one) => {
              const { left, right } = one.getBoundingClientRect();
              return right > innerWidth + 0.5 || left < -0.5;
            })
            .map((one) => `${one.tagName}.${one.className}`),
        ),
      ).toEqual([]);
    };

    // Five pages on one line, and all of them big enough for a finger.
    const items = await menu
      .getByRole('link')
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as DOMRect));
    expect(items).toHaveLength(5);
    expect(new Set(items.map(({ top }) => top)).size).toBe(1);
    for (const item of items) expect(item.height).toBeGreaterThanOrEqual(44);

    await menu.getByRole('link', { name: 'Recap' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Recap' })).toBeVisible();
    await expect(cards.first()).toBeVisible();
    await expect(days.getByRole('link', { name: 'Latest' })).toHaveAttribute('aria-current');
    await fits();
    const newest = await day.innerText();

    // Other tests finish games of later days, which have no report. The first of the three is wanted.
    const reported = cards.filter({ hasText: 'Best players' });
    let last = newest;
    do {
      await days.getByRole('link', { name: 'Previous day' }).click();
      await expect(day).not.toHaveText(last);
      last = await day.innerText();
    } while ((await reported.count()) === 0);
    const shown = await day.innerText();
    const address = page.url();
    expect(address).toMatch(/\/recap\?date=\d{4}-\d{2}-\d{2}$/);
    await fits();

    // The same floor between all cards, equal heights in a row, and the numbers at the same places.
    const measured = await cards.evaluateAll((all) =>
      all.map((one) => {
        const { left, right, top, bottom } = one.getBoundingClientRect();
        const ends = [...one.querySelectorAll('thead th')].map((cell) =>
          Math.round(cell.getBoundingClientRect().right - left),
        );
        return { left, right, top, bottom, ends };
      }),
    );
    const columns = new Map<number, string>();
    for (const [index, one] of measured.entries()) {
      const places = one.ends.join(' ');
      expect(places).toBe(columns.get(one.ends.length) ?? places);
      columns.set(one.ends.length, places);
      const before = measured[index - 1];
      if (!before) continue;
      if (one.left > before.left) {
        expect(one.left - before.right).toBeCloseTo(16, 0);
        expect([one.top, one.bottom]).toEqual([before.top, before.bottom]);
      } else {
        expect(one.top - before.bottom).toBeCloseTo(16, 0);
      }
    }

    // The periods add up to the total, for both teams.
    const card = reported.first();
    for (const row of [1, 2]) {
      const numbers = (await card.getByRole('row').nth(row).getByRole('cell').allInnerTexts()).map(
        Number,
      );
      expect(numbers.length).toBeGreaterThanOrEqual(5);
      const total = numbers.pop();
      expect(numbers.reduce((sum, one) => sum + one)).toBe(total);
    }
    await expect(card.getByText('Won', { exact: true })).toHaveCount(1);
    await expect(card.getByText(/^\d+\spoints?, \d+\srebounds?, \d+\sassists?$/)).toHaveCount(2);

    const link = card.getByRole('heading').getByRole('link');
    const name = await link.innerText();
    await link.click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(back).toHaveCount(1);
    await back.click();
    await expect(day).toHaveText(shown);
    const same = page.getByRole('main').getByRole('link', { name, exact: true });
    await expect(same).toBeFocused();
    await expect(same).toBeInViewport();

    // The browser's own Back finds the day too.
    await same.click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await page.goBack();
    await expect(day).toHaveText(shown);

    await days.getByRole('link', { name: 'Latest' }).click();
    await expect(day).toHaveText(newest);
    await expect(page).toHaveURL('/recap');
  });
}
