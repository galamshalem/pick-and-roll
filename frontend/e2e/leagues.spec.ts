import type { Locator, Page } from '@playwright/test';
import { expect, sampleGame, signUp, test, type Matchup } from './helpers.ts';

const LEAGUE = 'Friends who really like basketball a lot, season 1'; // 50 characters
const RENAMED = 'WWWWWWWWWW basketball championship of the neighbor'; // 50 characters too
const MANAGE = 'Manage the league';
const PLUS = 'Create or join a league';
// As long as usernames can be.
const CREATOR = 'creator_WWWWWWWWWWWW';
const FRIEND = 'friend_of_a_creator_';
// The day after tomorrow, and not used by another test: this one finishes it.
const GAME: Matchup = {
  id: '401910203',
  away: 'Indiana Pacers',
  home: 'Denver Nuggets',
};

// Chromium refuses the newer clipboard here, so this is the other way to copy.
test('copies the code of a league, to paste it where friends join', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await signUp(page, 'copy_and_paste');
  await page.getByRole('link', { name: 'Leagues' }).click();
  await page.getByRole('button', { name: PLUS }).click();
  await page.getByLabel('League name').fill('Copy league');
  await page.getByRole('button', { name: 'Create league' }).click();
  const invite = page.getByRole('region', { name: 'Invite friends' });
  const code = await invite.locator('code').innerText();
  const button = invite.getByRole('button', { name: 'Copy code' });
  await button.scrollIntoViewIfNeeded();
  const place = () =>
    button.evaluate((one) => [one.getBoundingClientRect().toJSON() as DOMRect, window.scrollY]);
  const before = await place();

  await button.click();
  await expect(invite.getByRole('status')).toHaveText('Copied. Send it to a friend.');
  await expect(invite.getByText('Copied', { exact: true })).toHaveCSS('opacity', '1');
  await expect(button).toBeFocused();
  expect(await place()).toEqual(before);
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('');
  await expectNoOverflow(page);
  await expect(invite.getByText('Copied', { exact: true })).toHaveCSS('opacity', '0');

  await page.getByRole('link', { name: 'Back to Leagues' }).click();
  await page.getByRole('button', { name: PLUS }).click();
  await page.getByText('Join a league', { exact: true }).click();
  await page.getByLabel('Code').focus();
  await page.keyboard.press('ControlOrMeta+V');
  await expect(page.getByLabel('Code')).toHaveValue(code);
});

test('two friends share a league and see the same table', async ({ page, otherBrowser }) => {
  for (const one of [page, otherBrowser]) await one.setViewportSize({ width: 320, height: 720 });
  await signUp(page, CREATOR);
  // Before the league is there. It counts, because the game starts later.
  const picked = await page.request.post(`/api/games/${GAME.id}/pick`, { data: { side: 'away' } });
  expect(picked.ok()).toBe(true);
  await page.getByRole('link', { name: 'Leagues' }).click();
  await expect(page.getByRole('heading', { name: "You aren't in a league yet" })).toBeVisible();
  await expectNoOverflow(page);
  const plus = page.getByRole('button', { name: PLUS });
  await expectCorner(page);
  await plus.click();
  const dialog = page.getByRole('dialog', { name: PLUS });
  await expect(dialog.getByRole('radio', { name: 'Create a league' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Create league' })).toBeInViewport({ ratio: 1 });
  await expectNoOverflow(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(plus).toBeFocused();
  await plus.dblclick();
  await expect(dialog.getByRole('radio', { name: 'Create a league' })).toBeFocused();
  await page.mouse.click(160, 700);
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(plus).toBeFocused();

  await plus.click();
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
  await otherBrowser.getByRole('button', { name: PLUS }).click();
  await otherBrowser.getByText('Join a league', { exact: true }).click();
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
    // The Sixth Man has finished games already, but from before the league.
    await expect(one.getByText('No finished picks yet.')).toBeVisible();
    for (const name of [CREATOR, FRIEND, 'Sixth Man']) {
      expect(await cellsOf(one, name)).toEqual(['1', '0', '0', '–No finished picks']);
    }
    await expect(one.getByText('2 of 20 people and the Sixth Man')).toBeVisible();
    await expectNoOverflow(one);
  }

  await test.step('a game that is finished later gives points', async () => {
    // The Sixth Man picked Denver, so it gets nothing, and the creator the upset bonus too.
    await sampleGame('finish', GAME, 104, 99);
    await page.reload();
    await expect(page.getByText('No finished picks yet.')).toHaveCount(0);
    expect(await cellsOf(page, CREATOR)).toEqual(['1', '15', '1', '100%']);
    expect(await cellsOf(page, 'Sixth Man')).toEqual(['2', '0', '1', '0%']);
    expect(await cellsOf(page, FRIEND)).toEqual(['2', '0', '0', '–No finished picks']);
    await expectNoOverflow(page);
  });

  await page.getByRole('link', { name: 'Back to Leagues' }).click();
  const row = page.getByRole('link', { name: `${LEAGUE} 2 people` });
  await expect(row).toBeFocused();
  await expectNoOverflow(page);
  await expectCorner(page);

  await test.step('the creator renames it, and the friend sees that', async () => {
    await row.click();
    await expect(page.getByRole('heading', { level: 1, name: LEAGUE })).toBeVisible();
    const manage = page.getByRole('button', { name: MANAGE });
    await expectTopRight(page, manage);
    await manage.click();
    const window = page.getByRole('dialog', { name: MANAGE });
    await expect(window.getByRole('heading', { name: MANAGE })).toBeFocused();
    await expectNoOverflow(page);
    await window.getByLabel('League name').fill(RENAMED);
    await window.getByRole('button', { name: 'Rename' }).click();
    await expect(page.getByText('Saved. Everybody sees the new name.')).toBeVisible();
    // Escape doesn't hide how it ends, however often it is pressed.
    let fail = () => {};
    const failing = new Promise<void>((resolve) => (fail = resolve));
    await page.route('**/api/leagues/*', async (route) => {
      await failing;
      await route.fulfill({ status: 500, body: '{}' });
    });
    await window.getByRole('button', { name: 'Rename' }).click();
    await expect(window.getByRole('button', { name: 'Saving…' })).toBeVisible();
    for (let n = 0; n < 3; n += 1) await page.keyboard.press('Escape');
    fail();
    await expect(window.getByRole('alert')).toContainText('Something went wrong');
    await page.unrouteAll();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog')).toHaveCount(0);
    await expect(manage).toBeFocused();
    await manage.dblclick();
    await expect(window.getByRole('heading', { name: MANAGE })).toBeFocused();
    await page.mouse.click(160, 715);
    await expect(window).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: RENAMED })).toBeVisible();
    await expectNoOverflow(page);
    await otherBrowser.reload();
    await expect(otherBrowser.getByRole('heading', { level: 1, name: RENAMED })).toBeVisible();
    await expect(otherBrowser.getByRole('button', { name: 'Leave league' })).toBeVisible();
    await expect(
      otherBrowser.getByRole('button', { name: /manage|rename|delete|picture/i }),
    ).toHaveCount(0);
    await expectNoOverflow(otherBrowser);
  });

  await test.step('the creator adds a picture, and the friend sees it', async () => {
    const dialog = page.getByRole('dialog', { name: 'League picture' });
    const add = page.getByRole('button', { name: 'Add league picture' });
    const edit = page.getByRole('button', { name: 'Edit league picture' });
    await expectOnCircle(page, add);
    await choosePhoto(page, add, Buffer.from('These are only words.'));
    await expect(dialog.getByRole('alert')).toContainText("We can't read this as a picture.");
    const another = dialog.getByRole('button', { name: 'Choose another photo' });
    await expect(another).toBeFocused();
    await expectNoOverflow(page);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(add).toBeFocused();

    await choosePhoto(page, add, await photoOnItsSide(page));
    await expect(
      dialog.getByText('This is how everybody in the league will see it.'),
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Save picture' })).toBeFocused();
    const preview = dialog.locator('.league-badge img');
    expect(await look(preview)).toEqual({ width: 640, height: 640, top: 'red', bottom: 'blue' });
    // Nothing of what the camera wrote into the file is left.
    const sent = Buffer.from((await preview.getAttribute('src'))!.split(',')[1]!, 'base64');
    expect(sent.includes('Exif')).toBe(false);
    await expectNoOverflow(page);
    await dialog.getByRole('button', { name: 'Save picture' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Saved. Everybody in the league')).toBeVisible();
    await expect(edit).toBeFocused();
    await expectOnCircle(page, edit);
    const saved = { width: 640, height: 640, top: 'red', bottom: 'blue' };
    expect(await look(page.locator('.hero .league-badge img'))).toEqual(saved);
    await expectNoOverflow(page);

    await otherBrowser.reload();
    expect(await look(otherBrowser.locator('.hero .league-badge img'))).toEqual(saved);
    await expect(otherBrowser.getByRole('button', { name: 'Leave league' })).toBeVisible();
    await expect(otherBrowser.getByRole('button', { name: /league picture/ })).toHaveCount(0);
    for (const one of [page, otherBrowser]) await expectLargePicture(one, saved);
    await expect(otherBrowser.locator('input[type=file]')).toHaveCount(0);
    await otherBrowser.getByRole('link', { name: 'Back to Leagues' }).click();
    const inList = otherBrowser.getByRole('list', { name: 'My leagues' });
    await expect(inList.getByRole('button')).toHaveCount(0);
    expect(await look(inList.locator('.league-badge img'))).toEqual(saved);

    await edit.click();
    await expect(dialog.getByRole('button', { name: 'Change picture' })).toBeFocused();
    await page.mouse.click(160, 715);
    await expect(dialog).toHaveCount(0);
    await expect(edit).toBeFocused();
    await edit.click();
    await choosePhoto(
      page,
      dialog.getByRole('button', { name: 'Change picture' }),
      await photoOnItsSide(page),
    );
    await expect(dialog.getByRole('button', { name: 'Save picture' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(edit).toBeFocused();
    await edit.click();
    await dialog.getByRole('button', { name: 'Remove picture' }).click();
    await expect(page.getByText('Removed.')).toBeVisible();
    await expect(add).toBeFocused();

    // The same from the managing window, which makes room for the other one.
    const manage = page.getByRole('button', { name: MANAGE });
    await manage.click();
    const inWindow = page.getByRole('button', { name: 'Add a picture' });
    await choosePhoto(page, inWindow, await photoOnItsSide(page));
    await expect(dialog.getByRole('button', { name: 'Save picture' })).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(manage).toBeFocused();
    await expect(page.locator('.league-badge img')).toHaveCount(0);
    await otherBrowser.reload();
    await expect(inList.locator('.league-badge')).toHaveText('WB');
    await expect(inList.locator('.league-badge img')).toHaveCount(0);
    await inList.getByRole('link').click();
    await expect(otherBrowser.getByRole('heading', { level: 1, name: RENAMED })).toBeVisible();
  });

  await test.step('the dialogs keep the focus, and Escape cancels', async () => {
    for (const name of ['Delete league', 'Leave league']) {
      const manage = page.getByRole('button', { name: MANAGE });
      const isDelete = name === 'Delete league';
      if (isDelete) await manage.click();
      await page.getByRole('button', { name }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const dialog = page.getByRole('alertdialog');
      await expect(dialog).toContainText(RENAMED);
      const cancel = dialog.getByRole('button', { name: 'Cancel' });
      await expect(cancel).toBeFocused();
      await expect(cancel).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole('button').last()).toBeInViewport({ ratio: 1 });
      await expectNoOverflow(page);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(isDelete ? manage : page.getByRole('button', { name })).toBeFocused();
    }
  });

  await test.step('the creator leaves, and the friend manages and deletes it', async () => {
    await page.getByRole('button', { name: 'Leave league' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Leave league' }).click();
    await expect(page.getByText(`You left “${RENAMED}”.`)).toBeFocused();
    await expect(page.getByRole('heading', { name: "You aren't in a league yet" })).toBeVisible();
    await expectNoOverflow(page);
    // Back is the list again, with the row I came from in its address, and not the league.
    await page.goBack();
    await expect(page).toHaveURL(/\/leagues(#league-\d+)?$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Leagues' })).toBeVisible();

    await otherBrowser.reload();
    await expect(otherBrowser.getByRole('table').getByRole('rowheader')).toHaveCount(2);
    // Whoever stays has become the manager.
    await otherBrowser.getByRole('button', { name: MANAGE }).click();
    await otherBrowser.getByRole('button', { name: 'Delete league' }).click();
    const dialog = otherBrowser.getByRole('alertdialog');
    await expect(dialog).toContainText('You are the only one in this league.');
    await dialog.getByRole('button', { name: 'Delete league' }).click();
    await expect(otherBrowser.getByText(`“${RENAMED}” was deleted.`)).toBeFocused();
    for (const one of [page, otherBrowser]) {
      await one.goto('/leagues');
      await expect(one.getByRole('heading', { name: "You aren't in a league yet" })).toBeVisible();
    }
  });
});

/** Place, points, picks and percentage of one person in the table. */
async function cellsOf(page: Page, name: string) {
  const row = page.getByRole('table', { name: 'Table' }).getByRole('row', { name });
  await expect(row).toHaveCount(1);
  return row.getByRole('cell').evaluateAll((all) => all.map((cell) => cell.textContent));
}

/** On the line of the way back, at the right end of the green box. */
async function expectTopRight(page: Page, button: Locator) {
  await page.evaluate(() => document.fonts.ready);
  const boxOf = async (one: Locator) => (await one.boundingBox())!;
  const hero = await boxOf(page.locator('.hero'));
  const back = await boxOf(page.getByRole('link', { name: 'Back to Leagues' }));
  const press = await boxOf(button);
  expect(press.height).toBeGreaterThanOrEqual(44);
  expect(hero.x + hero.width - press.x - press.width).toBeLessThan(24);
  expect(Math.abs(press.y - back.y)).toBeLessThan(2);
  expect(press.x).toBeGreaterThan(back.x + back.width);
}

async function choosePhoto(page: Page, button: Locator, buffer: Buffer) {
  const chooser = page.waitForEvent('filechooser');
  await button.click();
  await (await chooser).setFiles({ name: 'us.jpg', mimeType: 'image/jpeg', buffer });
}

/** The button is at the bottom right of the circle, large enough for a finger, and beside the name. */
async function expectOnCircle(page: Page, button: Locator) {
  const boxOf = async (one: Locator) => (await one.boundingBox())!;
  const circle = await boxOf(page.locator('.hero .league-badge'));
  const press = await boxOf(button);
  const name = await boxOf(page.getByRole('heading', { level: 1 }));
  expect(Math.min(press.width, press.height)).toBeGreaterThanOrEqual(44);
  expect(press.x).toBeGreaterThan(circle.x + 10);
  expect(press.y).toBeGreaterThan(circle.y + 10);
  const isBeside = press.x + press.width <= name.x;
  expect(isBeside || press.y + press.height <= name.y).toBe(true);
}

/**
 * A photo like that of a phone held upright: 1200 by 800 pixels with its left side red and its right side
 * blue, and a note in the file (Exif) to turn it a quarter to the right. So red belongs at the top.
 */
async function photoOnItsSide(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 800;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'red';
    context.fillRect(0, 0, 600, 800);
    context.fillStyle = 'blue';
    context.fillRect(600, 0, 600, 800);
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  const jpeg = Buffer.from(base64, 'base64');
  // One entry: orientation (0x0112), a short, once, with the value 6.
  const exif = Buffer.from(
    'ffe100224578696600004d4d002a00000008000101120003000000010006000000000000',
    'hex',
  );
  return Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]);
}

/** Presses the middle of the picture. The window has all of it, and closes in every way. */
async function expectLargePicture(page: Page, saved: Awaited<ReturnType<typeof look>>) {
  const picture = page.getByRole('button', { name: `Show the picture of ${RENAMED}` });
  const window = page.getByRole('dialog', { name: RENAMED });
  const before = page.viewportSize()!;
  for (const [width, height, atLeast] of [
    [320, 568, 240],
    [568, 320, 150],
    [1280, 800, 400],
  ] as const) {
    await page.setViewportSize({ width, height });
    await picture.click();
    const image = window.locator('img');
    expect(await look(image)).toEqual(saved);
    const box = (await image.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(atLeast);
    expect(box.height).toBeCloseTo(box.width, 0);
    await expect(image).toBeInViewport({ ratio: 1 });
    expect(await window.evaluate((one) => one.scrollHeight - one.clientHeight)).toBe(0);
    await expectNoOverflow(page);
    if (width === 320) await window.getByRole('button', { name: 'Close' }).click();
    else if (width === 568) await page.keyboard.press('Escape');
    else await page.mouse.click(5, 400);
    await expect(window).toHaveCount(0);
    await expect(picture).toBeFocused();
  }
  await page.setViewportSize(before);
}

/** The size of a loaded picture, and its colors near the top and the bottom. */
async function look(image: Locator) {
  await expect
    .poll(() => image.evaluate((one: HTMLImageElement) => one.complete && one.naturalWidth > 0))
    .toBe(true);
  return image.evaluate((one: HTMLImageElement) => {
    const { naturalWidth: width, naturalHeight: height } = one;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.drawImage(one, 0, 0);
    const colorAt = (share: number) => {
      const [red, green, blue] = context.getImageData(width / 2, height * share, 1, 1).data;
      if (red! > 200 && green! < 60 && blue! < 60) return 'red';
      return blue! > 200 && red! < 60 && green! < 60 ? 'blue' : `${red} ${green} ${blue}`;
    };
    return { width, height, top: colorAt(0.1), bottom: colorAt(0.9) };
  });
}

/** The + is in the bottom right corner of the green box, and covers none of the words in it. */
async function expectCorner(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  const boxOf = async (one: Locator) => (await one.boundingBox())!;
  const hero = await boxOf(page.locator('.hero'));
  const plus = await boxOf(page.getByRole('button', { name: PLUS }));
  expect(plus.width).toBeGreaterThanOrEqual(56);
  expect(plus.height).toBeGreaterThanOrEqual(56);
  const right = hero.x + hero.width - plus.x - plus.width;
  const bottom = hero.y + hero.height - plus.y - plus.height;
  for (const space of [right, bottom]) {
    expect(space).toBeGreaterThan(8);
    expect(space).toBeLessThan(36);
  }
  const words = await boxOf(page.locator('.hero-add > div'));
  expect(words.x + words.width).toBeLessThanOrEqual(plus.x);
}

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
