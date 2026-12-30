import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  test as base,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { BACKEND_DIR, WEB_URL } from './env.ts';

export const test = base.extend<{ otherBrowser: Page }>({
  context: async ({ context }, runTest) => {
    await withoutInternet(context, () => runTest(context));
  },
  /** A page in a second browser, with its own cookies. */
  otherBrowser: async ({ browser }, runTest) => {
    const context = await browser.newContext({ baseURL: WEB_URL });
    await withoutInternet(context, async () => runTest(await context.newPage()));
    await context.close();
  },
});

/** Only the two servers of this run can be reached. Images from ESPN fail, as they do offline. */
async function withoutInternet(context: BrowserContext, runTest: () => Promise<void>) {
  const refused = new Set<string>();
  await context.route(
    (url) => url.origin !== WEB_URL && url.protocol.startsWith('http'),
    (route) => {
      refused.add(new URL(route.request().url()).hostname);
      return route.abort('internetdisconnected');
    },
  );
  await runTest();
  // Logos and photos are the only thing the app may ask another site for.
  expect([...refused].filter((host) => host !== 'a.espncdn.com')).toEqual([]);
}
export { expect };

/** The parts of a game in an API answer that the tests look at. */
export interface ApiGame {
  id: string;
  date: string;
  status: string;
  pick: { side: string } | null;
  bot: { home_win_probability: number; reasons: string[] } | null;
}

export interface Matchup {
  id: string;
  away: string;
  home: string;
}

/** Changes a sample game with the backend's own command: nothing on the network can do this. */
export async function sampleGame(
  action: 'start' | 'finish',
  { id }: Matchup,
  awayScore: number,
  homeScore: number,
) {
  const args = ['run', 'python', '-m', 'app.sample', action, id, `${awayScore}`, `${homeScore}`];
  await promisify(execFile)('uv', args, {
    cwd: BACKEND_DIR,
    env: { ...process.env, DATABASE_PATH: process.env.E2E_DATABASE_PATH },
  });
}

export const PASSWORD = 'only-for-this-test';

export const emailOf = (username: string) => `${username}@example.com`;

export async function signUp(page: Page, username: string) {
  await page.goto('/register');
  await page.getByLabel('Email').fill(emailOf(username));
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Vote' })).toBeVisible();
}

export async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

/** With the link in the bar, and the button on the account page. */
export async function logOut(page: Page) {
  await page.getByRole('link', { name: /^My account/ }).click();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL('/login');
}

/** From Vote to the day that is `days` later, with the links on the page. */
export async function openDay(page: Page, days: 1 | 2) {
  const menu = page.getByRole('navigation', { name: 'Main' });
  await menu.getByRole('link', { name: 'Vote' }).click();
  await expect(page.getByRole('heading', { name: 'Vote' })).toBeVisible();
  for (let day = 1; day <= days; day += 1) {
    const before = page.url();
    await page.getByRole('link', { name: 'Next day' }).click();
    await expect(page).not.toHaveURL(before);
  }
  await expect(page.getByRole('list', { name: 'Games' })).toBeVisible();
}

export function boxOf(page: Page, { away, home }: Matchup): Locator {
  return page.getByRole('link', { name: new RegExp(`^${away}.* vs ${home}`) });
}

export async function openGame(page: Page, matchup: Matchup) {
  await boxOf(page, matchup).click();
  await expect(
    page.getByRole('heading', { level: 1, name: `${matchup.away} at ${matchup.home}` }),
  ).toBeVisible();
}

export async function lockPick(page: Page, team: string) {
  // The radio button itself is hidden: people press the team.
  await page.getByRole('group', { name: 'Who wins?' }).getByText(team).click();
  await page.getByRole('button', { name: `Lock in ${team}` }).click();
  await expect(page.getByText(`You locked in ${team}`)).toBeVisible();
}

export async function apiGame(page: Page, { id }: Matchup): Promise<ApiGame> {
  const answer = await page.request.get(`/api/games/${id}`);
  expect(answer.status()).toBe(200);
  return (await answer.json()) as ApiGame;
}
