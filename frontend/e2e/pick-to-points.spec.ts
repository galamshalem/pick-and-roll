import {
  apiGame,
  boxOf,
  expect,
  lockPick,
  openDay,
  openGame,
  sampleGame,
  signUp,
  test,
  type ApiGame,
  type Matchup,
} from './helpers.ts';

interface Case extends Matchup {
  /** Days after today. No game of today is used, so the time of day never matters. */
  day: 1 | 2;
  pick: 'away' | 'home';
  /** What the bot must give the picked team, in percent, for the case to mean what it says. */
  chance: [atLeast: number, below: number];
  score: [away: number, home: number];
  result: 'Correct' | 'Wrong';
  points: string;
  /** The sum under the result, as the page writes it. */
  parts?: string;
  /** All points after this game. */
  after: number;
}

// In order of tip-off, which is the order streaks follow. The points are worked out by hand from the
// rules in PLAN.md: 10 for a correct pick, 5 more if the bot gave the team less than 40%, and 2 more
// from the third correct pick in a row.
const CASES: Case[] = [
  {
    // A normal win: 10.
    ...{ id: '401910188', away: 'Charlotte Hornets', home: 'Atlanta Hawks', day: 1 },
    ...{ pick: 'home', chance: [40, 100], score: [101, 110], result: 'Correct' },
    points: '+10 points',
    parts: 'Correct pick +10',
    after: 10,
  },
  {
    // An upset by the home team: 10 + 5.
    ...{ id: '401910189', away: 'Indiana Pacers', home: 'Utah Jazz', day: 1 },
    ...{ pick: 'home', chance: [0, 40], score: [99, 104], result: 'Correct' },
    points: '+15 points',
    parts: 'Correct pick +10Upset bonus +5',
    after: 25,
  },
  {
    // The third in a row, no upset: 10 + 2.
    ...{ id: '401910190', away: 'New Orleans Pelicans', home: 'Brooklyn Nets', day: 1 },
    ...{ pick: 'home', chance: [40, 100], score: [95, 120], result: 'Correct' },
    points: '+12 points',
    parts: 'Correct pick +10Heat Check +2 · 3 in a row',
    after: 37,
  },
  {
    // The fourth in a row, and an upset by the away team: 10 + 5 + 2.
    ...{ id: '401910191', away: 'Toronto Raptors', home: 'Orlando Magic', day: 1 },
    ...{ pick: 'away', chance: [0, 40], score: [118, 117], result: 'Correct' },
    points: '+17 points',
    parts: 'Correct pick +10Upset bonus +5Heat Check +2 · 4 in a row',
    after: 54,
  },
  {
    // A wrong pick: 0, and the streak ends.
    ...{ id: '401910192', away: 'Detroit Pistons', home: 'Chicago Bulls', day: 1 },
    ...{ pick: 'away', chance: [40, 100], score: [100, 108], result: 'Wrong' },
    points: '0 points',
    after: 54,
  },
  {
    // The first of a new streak: 10.
    ...{ id: '401910195', away: 'Oklahoma City Thunder', home: 'Houston Rockets', day: 2 },
    ...{ pick: 'home', chance: [40, 100], score: [107, 111], result: 'Correct' },
    points: '+10 points',
    parts: 'Correct pick +10',
    after: 64,
  },
  {
    // The bot's underdog, but not under 40%, and the second in a row: 10.
    ...{ id: '401910200', away: 'Utah Jazz', home: 'Sacramento Kings', day: 2 },
    ...{ pick: 'away', chance: [40, 50], score: [125, 119], result: 'Correct' },
    points: '+10 points',
    parts: 'Correct pick +10',
    after: 74,
  },
];
// 10 + 15 + 12 + 17 + 0 + 10 + 10
const TOTAL = '74 points';

const FIRST = CASES[0]!;
const STARTED: Matchup = {
  id: '401910187',
  away: 'Portland Trail Blazers',
  home: 'Washington Wizards',
};
/** Never starts. */
const WAITING: Matchup = {
  id: '401910204',
  away: 'Minnesota Timberwolves',
  home: 'Golden State Warriors',
};

test('a pick stays final and hides the bot until it is locked, and ends in the right points', async ({
  page,
}) => {
  const botPanel = page.getByRole('region', { name: "The Sixth Man's pick" });

  await signUp(page, 'point_guard');
  await openDay(page, 1);
  await expect(boxOf(page, FIRST)).toContainText('Not picked');

  await test.step('nothing gives the bot away before the pick', async () => {
    const before = await apiGame(page, FIRST);
    expect(before).toMatchObject({ status: 'scheduled', pick: null, bot: null });
    const day = await page.request.get(`/api/games?date=${before.date}`);
    const { games } = (await day.json()) as { games: ApiGame[] };
    expect(games.length).toBeGreaterThanOrEqual(5);
    expect(games.map(({ bot }) => bot)).toEqual(games.map(() => null));

    await openGame(page, FIRST);
    await expect(page.getByRole('button', { name: 'Lock in' })).toBeDisabled();
    await expect(botPanel).toHaveCount(0);
  });

  await test.step('the players of a team are one press away, and so is the game', async () => {
    await page.getByRole('link', { name: `Players & injuries, ${FIRST.home}` }).click();
    await expect(page.getByRole('heading', { level: 1, name: FIRST.home })).toBeVisible();
    // The way back is kept when the page is loaded again.
    await page.reload();
    await page.getByRole('link', { name: 'Back to CHA at ATL' }).click();
    await expect(page).toHaveURL(`/games/${FIRST.id}`);
    for (const radio of await page.getByRole('radio').all()) await expect(radio).not.toBeChecked();
    await expect(page.getByRole('radio')).toHaveCount(2);
  });

  await test.step('locking shows the pick and the reasons of the bot, once', async () => {
    await lockPick(page, FIRST.home);
    await expect(botPanel).toContainText(`The Sixth Man picks ${FIRST.home}`);
    const { bot } = await apiGame(page, FIRST);
    expect(bot!.reasons.length).toBeGreaterThan(0);
    await expect(botPanel.getByRole('list', { name: 'Reasons' }).getByRole('listitem')).toHaveText(
      bot!.reasons,
    );

    await expect(page.getByRole('radio')).toHaveCount(0);
    const again = await page.request.post(`/api/games/${FIRST.id}/pick`, {
      data: { side: 'away' },
    });
    expect(again.status()).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'already_picked' });
    expect((await apiGame(page, FIRST)).pick).toMatchObject({ side: 'home' });
  });

  await test.step('a game that has started is closed, and shows the bot', async () => {
    await openDay(page, 1);
    await openGame(page, STARTED);
    await expect(page.getByRole('radio')).toHaveCount(2);
    await page.getByRole('group', { name: 'Who wins?' }).getByText(STARTED.home).click();

    // It starts while the page is open, so the button is still there.
    await sampleGame('start', STARTED, 0, 0);
    await page.getByRole('button', { name: `Lock in ${STARTED.home}` }).click();
    await expect(page.getByRole('alert')).toHaveText(
      "Picks closed before your pick arrived, so it wasn't saved.",
    );
    await expect(page.getByRole('button', { name: /^Lock in/ })).toHaveCount(0);
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(botPanel).toBeVisible();

    const late = await page.request.post(`/api/games/${STARTED.id}/pick`, {
      data: { side: 'home' },
    });
    expect(late.status()).toBe(409);
    expect(await late.json()).toMatchObject({ code: 'game_locked' });
    expect((await apiGame(page, STARTED)).pick).toBeNull();
  });

  await test.step('the other picks', async () => {
    for (const game of CASES.slice(1)) {
      await openDay(page, game.day);
      await openGame(page, game);
      expect((await apiGame(page, game)).bot).toBeNull();
      await lockPick(page, game[game.pick]);
    }
    for (const game of CASES) {
      const home = (await apiGame(page, game)).bot!.home_win_probability * 100;
      const chance = game.pick === 'home' ? home : 100 - home;
      const [atLeast, below] = game.chance;
      expect(chance, `${game[game.pick]}: does this case still fit?`).toBeGreaterThanOrEqual(
        atLeast,
      );
      expect(chance, `${game[game.pick]}: does this case still fit?`).toBeLessThan(below);
    }
  });

  await test.step('the games end, and My picks has the points', async () => {
    for (const game of CASES) await sampleGame('finish', game, ...game.score);

    await page.getByRole('link', { name: 'My picks' }).click();
    const rows = page.locator('.pick-row');
    await expect(rows).toHaveCount(CASES.length);
    const results = rows.locator('.pick-result');
    // Newest first.
    await expect(results).toHaveText(
      CASES.map(
        ({ result, parts = '', points, after }) => `${result}${parts}${points}Total ${after}`,
      ).reverse(),
    );
    await expect(rows.getByRole('link')).toHaveText(
      CASES.map(({ away, home }) => new RegExp(`${away} at ${home}$`)).reverse(),
    );
    await expect(page.getByText(TOTAL, { exact: true })).toBeVisible();
    await expect(page.getByText('from 7 locked picks')).toBeVisible();

    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 720 });
    const outside = await page.evaluate(
      () =>
        [...document.querySelectorAll('main *')].filter(
          (element) =>
            !element.closest('.visually-hidden, svg') &&
            element.getBoundingClientRect().right > window.innerWidth + 0.5,
        ).length,
    );
    expect(outside).toBe(0);
    await page.setViewportSize(size);
  });

  await test.step('My points has only the games that gave points, with their bonuses', async () => {
    const waiting = await page.request.post(`/api/games/${WAITING.id}/pick`, {
      data: { side: 'home' },
    });
    expect(waiting.ok()).toBe(true);
    await page.reload();
    await expect(page.locator('.pick-row')).toHaveCount(CASES.length + 1);
    await page.getByRole('link', { name: 'See my points' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'My points' })).toBeVisible();
    await expect(page.getByText(TOTAL, { exact: true })).toBeVisible();
    const list = page.getByRole('list', { name: 'Games that gave you points, newest first' });
    const rows = list.locator('.earned-row');
    // The wrong pick is missing, and so is the one that still waits.
    const earned = CASES.filter(({ result }) => result === 'Correct').reverse();
    await expect(rows.getByRole('link')).toHaveText(
      earned.map(({ away, home }) => new RegExp(`${away} at ${home}$`)),
    );
    const upset = (team: string) =>
      new RegExp(`^Bonus: the Sixth Man gave ${team} only [\\d.]+% \\(upset\\) \\+5$`);
    const heat = (count: number) => `Bonus: ${count} correct picks in a row (Heat Check) +2`;
    const bonuses: Record<string, (string | RegExp)[]> = {
      'Utah Jazz': [upset('Utah Jazz')],
      'Brooklyn Nets': [heat(3)],
      'Orlando Magic': [upset('Toronto Raptors'), heat(4)],
    };
    for (const [index, game] of earned.entries()) {
      const row = rows.nth(index);
      await expect(row.locator('.pick-score')).toHaveText(game.score.map(String));
      await expect(row.getByText(game.points, { exact: true })).toBeVisible();
      await expect(row.locator('.earned-bonus')).toHaveText(bonuses[game.home] ?? []);
      await expect(row.locator('.earned-after')).toHaveText(`Total after this game ${game.after}`);
    }

    const summary = page.getByRole('region', { name: 'Points summary' });
    for (const [name, numbers] of [
      ['Correct picks', '6 × 1060'],
      ['Upset bonuses', '2 × 510'],
      ['Heat Checks', '2 × 24'],
      ['Total', '74'],
    ] as const) {
      const row = summary.getByRole('row', { name: new RegExp(`^${name}`) });
      expect((await row.getByRole('cell').allInnerTexts()).join('')).toBe(numbers);
    }

    const before = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 720 });
    const outside = await page.evaluate(
      () =>
        [...document.querySelectorAll('main *')].filter(
          (element) =>
            !element.closest('.visually-hidden, svg') &&
            element.getBoundingClientRect().right > window.innerWidth + 0.5,
        ).length,
    );
    expect(outside).toBe(0);
    await page.setViewportSize(before);

    // The whole row leads to the game, and the game back to the row.
    await rows.last().click();
    await expect(page.getByRole('link', { name: /^Back to/ })).toHaveText('Back to My points');
    await page.getByRole('link', { name: 'Back to My points' }).click();
    await expect(page).toHaveURL(new RegExp(`/points#game-${CASES[0]!.id}$`));
    await expect(rows.last().getByRole('link')).toBeFocused();
    await page.getByRole('link', { name: 'Back to My picks' }).click();
  });

  await test.step('My stats counts the same picks, for the bot too', async () => {
    let botRight = 0;
    for (const game of CASES) {
      const { bot } = await apiGame(page, game);
      const [away, home] = game.score;
      if (bot!.home_win_probability >= 0.5 === home > away) botRight += 1;
    }

    const before = page.viewportSize()!;
    await page.getByRole('link', { name: 'See my stats' }).click();
    const mine = page.getByRole('region', { name: 'My record' });
    await expect(mine).toContainText('86% correct');
    await expect(mine).toContainText('Right in 6 of 7 finished picks');
    await expect(mine).toContainText(TOTAL);
    const versus = page.getByRole('region', { name: 'You vs. the Sixth Man' });
    await expect(versus.getByRole('row', { name: /^Right/ })).toHaveText(`Right6${botRight}`);
    await expect(versus.getByRole('row', { name: /^Wrong/ })).toHaveText(`Wrong1${7 - botRight}`);
    const streaks = page.getByRole('region', { name: 'Correct picks in a row' });
    await expect(streaks.getByRole('definition')).toHaveText(['2', '4']);
    // Seven games, and no team picked three times.
    await expect(page.getByRole('region', { name: 'Best team' })).toContainText('None yet.');

    await page.setViewportSize({ width: 320, height: 720 });
    const outside = await page.evaluate(
      () =>
        [...document.querySelectorAll('main *')].filter(
          (element) =>
            !element.closest('.visually-hidden, svg') &&
            element.getBoundingClientRect().right > window.innerWidth + 0.5,
        ).length,
    );
    expect(outside).toBe(0);
    // The table has the whole box, so no number is broken over two lines.
    const [box, table] = [
      await versus.boundingBox(),
      await versus.getByRole('table').boundingBox(),
    ];
    expect(table!.width).toBeGreaterThan(box!.width - 40);
    await page.setViewportSize(before);
  });

  await test.step('the boxes say who was right', async () => {
    for (const day of [1, 2] as const) {
      await openDay(page, day);
      for (const game of CASES.filter((other) => other.day === day)) {
        await expect(boxOf(page, game)).toContainText(`Final ${game.score.join('-')}`);
        await expect(boxOf(page, game)).toContainText(game.result);
      }
    }
  });
});
