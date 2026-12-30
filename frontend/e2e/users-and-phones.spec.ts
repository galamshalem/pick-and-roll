import type { Locator, Page } from '@playwright/test';
import {
  apiGame,
  boxOf,
  emailOf,
  expect,
  lockPick,
  logIn,
  logOut,
  openDay,
  openGame,
  PASSWORD,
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
  await logOut(page);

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

const sampleSign = (page: Page) => page.getByRole('complementary', { name: 'About these games' });

test('registers, logs out and logs in again by email, on a small phone', async ({ page }) => {
  await signUp(page, 'by_email');
  await expect(page.getByText('by_email', { exact: true })).toBeVisible();
  await expect(page.getByText(emailOf('by_email'))).toHaveCount(0);
  // The header leaves out the username on a phone.
  await page.setViewportSize({ width: 320, height: 720 });
  await logOut(page);

  await expect(page.getByLabel('Username')).toHaveCount(0);
  await expect(sampleSign(page)).toContainText('This version has its own accounts.');
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole('button', { name: 'Log in' })).toBeInViewport({ ratio: 1 });
  await logIn(page, emailOf('by_email'), 'not-the-password');
  await expect(page.getByRole('alert')).toHaveText('Wrong email or password.');
  // Upper and lower case are the same.
  await logIn(page, emailOf('By_Email'));
  await expect(page.getByRole('heading', { name: 'Vote' })).toBeVisible();

  await logOut(page);
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Email').fill(emailOf('by_email'));
  await page.getByLabel('Username').fill('someone_else');
  await page.getByLabel('Password', { exact: true }).fill('long-enough');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByLabel('Email')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Email')).toBeFocused();
});

test('stops somebody who guesses a password, also when the next guess is right', async ({
  page,
}) => {
  await signUp(page, 'guessed');
  await logOut(page);
  for (let guess = 1; guess <= 10; guess += 1) {
    await logIn(page, emailOf('guessed'), `wrong-guess-${guess}`);
    const answer = page.getByRole('alert');
    await expect(answer).toHaveText('Wrong email or password.');
    if (guess < 10) await expect(page.getByRole('button', { name: 'Log in' })).toBeEnabled();
  }
  await logIn(page, emailOf('guessed'));
  await expect(page.getByRole('alert')).toHaveText('Too many attempts. Try again in 15 minutes.');
  await expect(page.getByLabel('Email')).toHaveValue(emailOf('guessed'));
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue(PASSWORD);
  await expect(page.getByRole('button', { name: 'Log in' })).toBeEnabled();
  // Nobody else has to wait.
  await signUp(page, 'not_guessed');
});

test('changes the password, which logs out the other browser', async ({ page, otherBrowser }) => {
  const email = emailOf('new_password');
  const newPassword = 'another-for-this-test';
  await signUp(page, 'new_password');
  await otherBrowser.goto('/login');
  await logIn(otherBrowser, email);
  await expect(otherBrowser.getByRole('heading', { name: 'Vote' })).toBeVisible();

  await page.getByRole('link', { name: 'My account: new_password' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'My account' })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  const change = page.getByRole('button', { name: 'Change password' });
  await page.getByLabel('Current password').fill('not-the-password');
  await page.getByLabel('New password').fill(newPassword);
  await change.click();
  await expect(page.getByLabel('Current password')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Current password')).toBeFocused();
  await page.getByLabel('Current password').fill(PASSWORD);
  await change.click();
  await expect(page.getByText('Password changed. Other browsers were logged out.')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'My account' })).toBeVisible();
  await otherBrowser.getByRole('link', { name: 'My picks' }).click();
  await expect(otherBrowser.getByText(/Your session has ended/)).toBeVisible();

  await logOut(page);
  await logIn(page, email, PASSWORD);
  await expect(page.getByRole('alert')).toHaveText('Wrong email or password.');
  await logIn(page, email, newPassword);
  await expect(page.getByRole('heading', { name: 'Vote' })).toBeVisible();
});

for (const [width, height] of [
  [1280, 800],
  [832, 700],
  [768, 1024],
  [640, 320],
  [320, 640],
] as const) {
  test(`the bar has room for a long name, and the account logs out, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    // As long as a username can be.
    await signUp(page, `bar_${width}_`.padEnd(20, 'W'));
    await page.evaluate(() => document.fonts.ready);
    const bar = page.getByRole('banner');
    await expect(bar.getByRole('button')).toHaveCount(0);
    const boxes = (one: Locator) =>
      one.evaluateAll((all) => all.map((each) => each.getBoundingClientRect().toJSON() as DOMRect));
    const items = await boxes(bar.getByRole('navigation').getByRole('link'));
    const [account] = await boxes(bar.getByRole('link', { name: /^My account/ }));
    expect(items).toHaveLength(5);
    // One line on a phone too, and the same space between all of them.
    expect(new Set(items.map(({ top }) => top)).size).toBe(1);
    expect(new Set([...items, account!].map((one) => one.height)).size).toBe(1);
    expect(account!.height).toBeGreaterThanOrEqual(44);
    const gaps = items.slice(1).map(({ left }, index) => left - items[index]!.right);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(0);
    if (width < 640) expect(account!.bottom).toBeLessThanOrEqual(items[0]!.top);
    else expect(items[4]!.right).toBeLessThanOrEqual(account!.left);
    expect(account!.right).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await logOut(page);
  });
}

for (const width of [320, 1280]) {
  test(`nothing moves when a team is chosen at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await signUp(page, `chooser_${width}`);
    await openDay(page, 2);
    await openGame(page, GAME);
    await expect(page.getByRole('link', { name: /^Back to/ })).toBeVisible();
    const card = page.getByRole('article');
    const places = () =>
      card
        .locator('.team-head, .team-name, .team-record, .players-link, .button-lock, .card-hint')
        .evaluateAll((parts) =>
          parts.map((part) => {
            const { x, y, width, height } = part.getBoundingClientRect();
            return [part.className, x, y, width, height].join(' ');
          }),
        );
    await page.evaluate(() => document.fonts.ready);
    const before = await places();
    for (const team of [GAME.away, GAME.home]) {
      await page.getByRole('group', { name: 'Who wins?' }).getByText(team).click();
      await expect(card.getByText('Selected')).toBeVisible();
      await expect(card.getByText('Your pick')).toHaveCount(0);
      expect(await places()).toEqual(before);
    }
  });
}

for (const width of [320, 1280]) {
  test(`shows the East beside the West, in the server's order, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await signUp(page, `standings_${width}`);
    await page.getByRole('link', { name: 'Teams' }).click();
    const [east, west] = ['East', 'West'].map((name) => page.getByRole('region', { name }));
    const rows = (column = page.getByRole('main')) =>
      column.getByRole('listitem').getByRole('link');
    await expect(rows(east)).toHaveCount(15);
    await expect(rows(west)).toHaveCount(15);

    const answer = await page.request.get('/api/teams');
    const teams = (await answer.json()) as {
      name: string;
      rank: number;
      wins: number;
      losses: number;
    }[];
    const expected = teams.map(
      ({ name, rank, wins, losses }) => `Place ${rank} ${name} Record ${wins}-${losses}`,
    );
    for (const [index, name] of expected.entries()) {
      await expect(rows().nth(index)).toHaveAccessibleName(name);
    }

    // Every team stands under the divider of its place.
    for (const [label, from, to] of [
      ['Playoffs', 1, 6],
      ['Play-in', 7, 10],
      ['Out', 11, 15],
    ] as const) {
      const size = teams.filter(({ rank }) => rank >= from && rank <= to).length;
      const lists = page.getByRole('list', { name: new RegExp(`^(East|West) ${label}$`) });
      await expect(rows(lists)).toHaveCount(size);
    }

    await page.evaluate(() => document.fonts.ready);
    const [left, right] = [(await east!.boundingBox())!, (await west!.boundingBox())!];
    expect(left.x + left.width).toBeLessThan(right.x);
    expect(left.y).toBe(right.y);
    const heights = await rows().evaluateAll((links) =>
      links.map((link) => link.getBoundingClientRect().height),
    );
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    // Every row has one line: nothing is squeezed onto a second one.
    expect(new Set(heights).size).toBe(1);

    // The same place as before the search.
    await page.getByLabel('Find a team').fill('new york');
    await expect(rows()).toHaveCount(1);
    const knicks = expected.find((name) => name.includes('New York Knicks'))!;
    await expect(rows()).toHaveAccessibleName(knicks);
    await expect(west!.getByText('No match')).toBeVisible();
    await expect(page.getByRole('main').getByRole('heading', { level: 3 })).toHaveCount(1);
    // Anywhere on the row, such as the record at its end.
    const box = (await rows().boundingBox())!;
    await rows().click({ position: { x: box.width - 4, y: 4 } });
    await expect(page.getByRole('heading', { level: 1, name: 'New York Knicks' })).toBeVisible();
  });
}

test("shows a player's career, and the way back to the same row", async ({ page }) => {
  await signUp(page, 'player_pages');
  await page.goto('/teams/20');
  await page.getByRole('searchbox', { name: 'Find a player' }).fill('lebron');
  const link = page.getByRole('link', { name: /^LeBron James/ });
  // The photo is part of the same link.
  await link.click({ position: { x: 10, y: 10 } });
  await expect(page.getByRole('heading', { level: 1, name: 'LeBron James' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '4x NBA champion' })).toBeVisible();
  await expect(page.getByText('4x MVP', { exact: true })).toBeVisible();
  await expect(page.getByText(/^\d+x All-Star$/)).toBeVisible();
  const places = page.getByRole('list', { name: 'All-time places' });
  await expect(places.getByRole('listitem').first()).toHaveText(
    /^NBA's all-time leading scorer \d\d,\d{3} points$/,
  );
  await expect(page.getByText('2014-2018, 2003-2010')).toBeVisible();
  const seasons = page.getByRole('region', { name: 'Season by season' }).getByRole('table');
  await expect(seasons.getByRole('row', { name: /^2003-04 CLE/ })).toBeVisible();
  await page.getByRole('radio', { name: 'Playoffs' }).check();
  await expect(seasons.getByRole('row', { name: /^2003-04/ })).toHaveCount(0);
  await expect(seasons.getByRole('row', { name: /^2011-12 MIA/ })).toBeVisible();

  await expect(page.getByRole('navigation', { name: 'Back' }).getByRole('link')).toHaveCount(1);
  await page.getByRole('link', { name: 'Back to Philadelphia 76ers' }).click();
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  await expect(page.getByRole('searchbox', { name: 'Find a player' })).toHaveValue('lebron');

  // Somebody whose career is not in the sample: ESPN is never asked there.
  await page.getByRole('searchbox', { name: 'Find a player' }).fill('embiid');
  await page.getByRole('link', { name: /^Joel Embiid/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Joel Embiid' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

  await page.goto('/players/1');
  await expect(page.getByRole('heading', { name: "We don't know that player" })).toBeVisible();
});

for (const width of [320, 768, 1024, 1280]) {
  test(`the status stands under the player at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await signUp(page, `roster_${width}`);
    await page.goto('/teams/20');
    await expect(page.getByRole('row').nth(1)).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const rows = await page.locator('.roster tbody tr').evaluateAll((all) =>
      all.map((row) => {
        const box = (selector: string) =>
          [...row.querySelectorAll(selector)]
            .map((one) => one.getBoundingClientRect())
            .filter((one) => one.width > 0);
        return {
          link: box('.player')[0]!,
          name: box('.player-name')[0]!,
          status: box('.availability')[0]!,
          numbers: box('.stat'),
        };
      }),
    );
    expect(rows.length).toBeGreaterThan(10);
    for (const { link, name, status, numbers } of rows) {
      expect(status.top).toBeGreaterThanOrEqual(link.bottom);
      if (width < 1024) continue;
      expect(status.left).toBeCloseTo(name.left, 0);
      // All ten on one line, or the words for a player without games.
      expect([0, 10]).toContain(numbers.length);
      for (const { top } of numbers) expect(top).toBeCloseTo(name.top, 0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test('opens the team of today from a team of the past, and comes back', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signUp(page, 'past_teams');
  await page.goto('/players/3202');
  const back = page.getByRole('navigation', { name: 'Back' }).getByRole('link');
  const player = page.getByRole('heading', { level: 1, name: 'Kevin Durant' });
  const seattle = page.getByRole('link', { name: /Seattle SuperSonics now Oklahoma City Thunder/ });
  await seattle.scrollIntoViewIfNeeded();
  const { width, height } = (await seattle.boundingBox())!;
  expect(width).toBeGreaterThan(200);
  expect(height).toBeGreaterThanOrEqual(44);
  // Anywhere on the row.
  await seattle.click({ position: { x: width - 4, y: height - 4 } });
  await expect(
    page.getByRole('heading', { level: 1, name: 'Oklahoma City Thunder' }),
  ).toBeVisible();
  await expect(back).toHaveText(['Back to Kevin Durant']);

  await back.click();
  await expect(player).toBeVisible();
  await expect(seattle).toBeFocused();
  await expect(seattle).toBeInViewport();
  await expect(back).toHaveCount(1);
  await seattle.click();
  await expect(player).toHaveCount(0);
  await page.goBack();
  await expect(player).toBeVisible();
  await expect(seattle).toBeInViewport();
});

test('finds a player of any team, and comes back to the same search', async ({ page }) => {
  await signUp(page, 'player_search');
  await page.goto('/teams');
  await page.getByLabel('Find a team').fill('ny');
  await page.getByLabel('Find a player').fill('james lebron');
  await expect(page.getByLabel('Find a team')).toHaveValue('');
  const link = page.getByRole('link', { name: /^LeBron James .*Philadelphia 76ers$/ });
  await expect(page.getByRole('list', { name: 'Players' }).getByRole('link')).toHaveCount(1);
  await expect(page.getByText('1 player', { exact: true })).toBeVisible();

  await link.click();
  await expect(page.getByRole('heading', { level: 1, name: 'LeBron James' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Back' }).getByRole('link')).toHaveCount(1);
  await page.getByRole('link', { name: 'Back to all teams' }).click();
  await expect(link).toBeFocused();
  await expect(page.getByLabel('Find a player')).toHaveValue('james lebron');
});

test('finds players without a team, and keeps their pages', async ({ page }) => {
  await signUp(page, 'no_team');
  await page.setViewportSize({ width: 320, height: 720 });
  for (const [name, sign] of [
    ['Kyle Lowry', 'Retired'],
    ['Russell Westbrook', 'Not on a team'],
  ] as const) {
    await page.goto('/teams');
    await page.getByLabel('Find a player').fill(name);
    const link = page.getByRole('link', { name: new RegExp(`^${name} .*${sign}$`) });
    await link.click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.locator('.player-title').getByText(sign, { exact: true })).toBeVisible();
    await expect(page.locator('.player-title .availability')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Season by season' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.getByRole('link', { name: 'Back to all teams' }).click();
    await expect(link).toBeFocused();
  }
});

test('no page is wider than a 320px phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  // As long as a username can be.
  await signUp(page, 'phone_user_WWWWWWWWW');
  await openDay(page, 2);
  await expect(sampleSign(page)).toContainText('Sample games');
  await expectNoOverflow(page.getByRole('list', { name: 'Games' }));

  await openGame(page, GAME);
  const card = page.getByRole('article');
  await expectNoOverflow(card);
  await expect(page.getByRole('button', { name: 'Lock in' })).toBeInViewport({ ratio: 1 });
  await card.getByRole('link', { name: `Players & injuries, ${GAME.away}` }).click();
  await expectNoOverflow(page.getByRole('table'));
  const firstPlayer = page.getByRole('row').nth(1);
  // How long somebody has been out may need a little scrolling, but not the status itself.
  await expect(firstPlayer.locator('.availability')).toBeInViewport({ ratio: 1 });
  await page.getByRole('link', { name: 'Back to MIN at GS' }).click();
  await expect(card).toBeVisible();
  await lockPick(page, GAME.away);
  await expectNoOverflow(card);
  // Without the internet the letters stand in for the logo.
  await expect(card.locator('.round-fallback').first()).toHaveText('MIN');

  await page.getByRole('link', { name: 'My picks' }).click();
  const row = page.getByRole('main').getByRole('listitem');
  await expectNoOverflow(row.filter({ hasText: `${GAME.away}Your pick` }));

  await expect(page.getByRole('heading', { level: 1, name: 'My picks' })).toBeInViewport();

  // A new user's picks aren't finished.
  await page.getByRole('link', { name: 'See my stats' }).click();
  await expect(page).toHaveURL('/stats');
  await expectNoOverflow(page.getByRole('heading', { name: 'No finished picks yet' }));
  await page.getByRole('link', { name: 'Back to My picks' }).click();
  await expect(page).toHaveURL('/picks');

  await page.getByRole('link', { name: /^My account/ }).click();
  await expectNoOverflow(page.getByRole('region', { name: 'Your details' }));

  await page.getByRole('link', { name: 'Teams' }).click();
  await expectNoOverflow(page.getByRole('list', { name: 'East Playoffs' }));
  await page.getByLabel('Find a player').fill('a');
  await expectNoOverflow(page.getByRole('list', { name: 'Players' }));

  await page.goto('/teams/16');
  await expectNoOverflow(page.getByRole('table'));

  await page.goto('/players/1966');
  const seasons = page.getByRole('region', { name: 'Season by season' });
  await expectNoOverflow(seasons);
  // The table scrolls in its own box, with the arrow keys too, and the season stays in view.
  await seasons.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => seasons.evaluate((box) => box.scrollLeft)).toBeGreaterThan(0);
  await seasons.evaluate((box) => box.scrollTo({ left: box.scrollWidth, behavior: 'instant' }));
  const heading = seasons.getByRole('columnheader', { name: 'Season' });
  await heading.scrollIntoViewIfNeeded();
  expect(await seasons.evaluate((box) => box.scrollLeft)).toBeGreaterThan(100);
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expectNoOverflow(seasons);

  await page.goto('/teams/16');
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
        const outside = [
          ...document.querySelectorAll(
            '.sample-sign, .sample-sign *, header *, main, main *, footer',
          ),
        ]
          .filter((element) => !element.closest('.visually-hidden, svg, .seasons'))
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

test('goes to any day from the calendar, and back with Today', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signUp(page, 'day_traveller');
  const today = page.getByRole('navigation', { name: 'Game day' }).getByText('Today');
  const opener = page.getByRole('button', { name: 'Choose a date' });
  const calendar = page.getByRole('dialog', { name: 'Choose a date' });
  await expect(today).toHaveAttribute('aria-current', 'page');

  await openDay(page, 2);
  // All four stand on one line, and the calendar is at its right end.
  await page.evaluate(() => document.fonts.ready);
  const boxes = await page
    .locator('.day-nav > *')
    .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes).toHaveLength(4);
  expect(new Set(boxes.map(({ top }) => Math.round(top))).size).toBe(1);
  expect(Math.min(...boxes.map(({ width, height }) => Math.min(width, height)))).toBeGreaterThan(
    43,
  );
  const hero = (await page.locator('.hero').boundingBox())!;
  expect(hero.x + hero.width - boxes[3]!.right).toBeLessThan(24);
  const inTwoDays = new URL(page.url()).search;

  await today.click();
  await expect(page).toHaveURL('/');
  await expect(today).toBeFocused();

  await test.step('with the keyboard only', async () => {
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(opener).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(calendar.getByRole('button', { name: /, today, shown now$/ })).toBeFocused();
    for (const edge of await calendar
      .locator('*')
      .evaluateAll((all) => all.map((one) => one.getBoundingClientRect().right))) {
      expect(edge).toBeLessThanOrEqual(320);
    }
    await page.keyboard.press('Escape');
    // Gone from the page, and not only closed, before it is opened again.
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(opener).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`/${inTwoDays}`);
    await expect(calendar).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.getByRole('list', { name: 'Games' })).toBeVisible();
  });

  await test.step('on a phone held sideways, opened with a double click', async () => {
    await page.setViewportSize({ width: 568, height: 320 });
    await opener.dblclick();
    await expect(calendar.locator('.day-shown')).toBeFocused();
    // Six weeks, the most there are.
    await calendar.getByLabel('Year').selectOption('2026');
    await calendar.getByLabel('Month', { exact: true }).selectOption('August');
    for (const part of [
      calendar.getByRole('heading', { name: 'Choose a date' }),
      calendar.getByRole('button', { name: 'Close' }),
      calendar.getByRole('button', { name: 'Next month' }),
      calendar.getByRole('button', { name: 'Monday, August 31, 2026' }),
    ]) {
      await expect(part).toBeInViewport({ ratio: 1 });
    }
    expect(await calendar.evaluate((one) => one.scrollHeight - one.clientHeight)).toBe(0);
    await page.mouse.click(4, 160);
    await expect(page.locator('dialog')).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 720 });
  });

  await test.step('far away there is no information', async () => {
    await opener.click();
    const year = calendar.getByLabel('Year');
    await year.selectOption(`${Number(await year.inputValue()) + 10}`);
    await calendar.locator('.day').first().click();
    await expect(page.getByRole('heading', { name: 'No information for this date' })).toBeVisible();
    await page.getByRole('link', { name: 'Go to today' }).click();
    await expect(page).toHaveURL('/');
    for (const [date, step] of [
      ['0001-01-01', 'Next day'],
      ['9999-12-31', 'Previous day'],
    ] as const) {
      await page.goto(`/?date=${date}`);
      await expect(
        page.getByRole('heading', { name: 'No information for this date' }),
      ).toBeVisible();
      await page.getByRole('link', { name: step }).click();
      await expect(page).not.toHaveURL(`/?date=${date}`);
      await opener.click();
      await expect(calendar).toBeVisible();
    }
  });
});

for (const [width, height] of [
  [1280, 800],
  [768, 1024],
  [640, 320],
  [320, 640],
] as const) {
  test(`the search on Vote moves nothing at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signUp(page, `searcher_${width}`);
    const search = page.getByRole('searchbox', { name: "Find a team's games" });
    const calendar = page.getByRole('button', { name: 'Choose a date' });
    const panel = page.locator('.search-panel-open');
    const link = panel.getByRole('link').last();
    const box = async (one: Locator) => (await one.boundingBox())!;
    const places = () =>
      page.locator('.hero, .day-nav > *, .schedule-search input, .game-box').evaluateAll((all) =>
        all.map((one) => {
          const { x, y, width, height } = one.getBoundingClientRect();
          return [x, y + scrollY, width, height].map(Math.round).join(' ');
        }),
      );

    // Today, and a day without games, with a long title and little page under it.
    for (const url of ['/', '/?date=2026-09-30']) {
      await page.goto(url);
      await expect(calendar).toBeEnabled();
      await expect(page.locator('.game-box, .notice').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const isBeside = url === '/' ? width >= 640 : width >= 1280;
      const [field, button, title] = [
        await box(search),
        await box(calendar),
        await box(page.getByRole('heading', { level: 1 })),
      ];
      expect(Math.abs(field.x + field.width - button.x - button.width)).toBeLessThan(1);
      expect(field.y < title.y + title.height).toBe(isBeside);
      expect(field.y < button.y).toBe(isBeside);

      const before = await places();
      await search.fill('la');
      await expect(panel.getByRole('link')).toHaveCount(6);
      expect(await places()).toEqual(before);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
      // All of it can be reached, and nothing lies over it.
      await link.scrollIntoViewIfNeeded();
      expect(
        await link.evaluate((one) => {
          const { x, y, width, height } = one.getBoundingClientRect();
          return one.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        }),
      ).toBe(true);
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(search).toHaveValue('la');
    }
  });
}

test("finds a team's games on Vote, picks one, and comes back to it", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await signUp(page, 'team_follower');
  const search = page.getByRole('searchbox', { name: "Find a team's games" });
  const games = page.locator('.game-box');
  const fitsPhone = async () => {
    await page.evaluate(() => document.fonts.ready);
    expect(
      await page.evaluate(() =>
        [...document.querySelectorAll('main *')]
          .filter((one) => !one.closest('.visually-hidden, .day-words, svg'))
          .filter((one) => one.getBoundingClientRect().right > innerWidth + 0.5)
          .map((one) => one.className),
      ),
    ).toEqual([]);
  };

  await test.step('with the keyboard only', async () => {
    await search.focus();
    await page.keyboard.type('zzz');
    await expect(page.getByText('No team matches.')).toBeVisible();
    await search.fill('');
    await page.keyboard.type('state w');
    await expect(page.getByRole('list', { name: 'Teams' }).getByRole('link')).toHaveCount(1);
    await fitsPhone();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('link', { name: GAME.home, exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/?team=9');
    await expect(page.getByRole('heading', { level: 1, name: GAME.home })).toBeVisible();
    await expect(page.locator('main')).toBeFocused();
  });

  await expect(page.getByRole('navigation', { name: 'Back' }).getByRole('link')).toHaveCount(1);
  for (const name of await games.allInnerTexts()) expect(name).toContain(GAME.home);
  await fitsPhone();
  await page.reload();

  const box = page
    .getByRole('link', { name: new RegExp(`${GAME.away}.* vs ${GAME.home}`) })
    .first();
  await expect(box).toContainText('Not picked');
  await box.click();
  await lockPick(page, GAME.home);
  await expect(page.getByRole('navigation', { name: 'Back' }).getByRole('link')).toHaveCount(1);
  await page.getByRole('link', { name: 'Back to GS games' }).click();
  await expect(box).toBeFocused();
  await expect(box).toBeInViewport();
  await expect(box).toContainText('Picked GS');

  // The browser's own Back does the same.
  await box.click();
  await expect(page.getByText(`You locked in ${GAME.home}`)).toBeVisible();
  await page.goBack();
  await expect(box).toBeFocused();

  await page.getByRole('link', { name: /^Earlier games/ }).click();
  await expect(page).toHaveURL('/?team=9&show=earlier');
  await expect(box).toHaveCount(0);
  await fitsPhone();
  await page.getByRole('link', { name: 'Back to Vote' }).click();
  await expect(page).toHaveURL('/');

  await page.goto('/?team=999');
  await expect(page.getByRole('heading', { name: "We don't know that team" })).toBeVisible();
});

test('a search keeps every letter of somebody who types fast', async ({ page }) => {
  await signUp(page, 'fast_typer');
  for (const [path, name] of [
    ['/teams', 'Find a player'],
    ['/teams', 'Find a team'],
    ['/', "Find a team's games"],
    ['/teams/20', 'Find a player'],
  ] as const) {
    await page.goto(path);
    const search = page.getByRole('searchbox', { name });
    for (let round = 0; round < 3; round++) {
      await search.fill('');
      await search.pressSequentially('stephen curry', { delay: 10 });
      await expect(search).toHaveValue('stephen curry');
    }
  }
});
