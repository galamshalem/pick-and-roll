import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { API_URL, BACKEND_DIR, WEB_URL } from './e2e/env.ts';

// Every run gets a new database. The workers load this file too, and find the folder in the
// environment. It is removed when the main process ends, after the servers have stopped.
if (!process.env.E2E_RUN_DIR) {
  const folder = mkdtempSync(join(tmpdir(), 'pick-and-roll-e2e-'));
  process.env.E2E_RUN_DIR = folder;
  process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
}
const databasePath = join(process.env.E2E_RUN_DIR, 'e2e.db');
process.env.E2E_DATABASE_PATH = databasePath;

const { port: apiPort, hostname } = new URL(API_URL);
const { port: webPort } = new URL(WEB_URL);

export default defineConfig({
  testDir: './e2e',
  // One database and one browser at a time: nothing depends on how busy the computer is.
  workers: 1,
  timeout: 60_000,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: WEB_URL,
    // Late games fall on the next local day there, so date mistakes show up.
    timezoneId: 'Asia/Jerusalem',
    locale: 'en-US',
    // A missing button should fail quickly and by name.
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      name: 'api',
      command: `uv run uvicorn app.main:app --host ${hostname} --port ${apiPort}`,
      cwd: BACKEND_DIR,
      env: {
        SAMPLE_DATA: 'true',
        DATABASE_PATH: databasePath,
        // Every test registers its own people, all from this computer.
        TEST_REGISTRATIONS_PER_HOUR: '1000',
      },
      url: `${API_URL}/api/health`,
      reuseExistingServer: false,
    },
    {
      // The production build, in a folder of its own.
      name: 'web',
      command:
        'npx vite build --outDir e2e/dist --emptyOutDir --logLevel warn && ' +
        `npx vite preview --outDir e2e/dist --host ${hostname} --port ${webPort} --strictPort`,
      env: { API_PROXY_TARGET: API_URL },
      url: WEB_URL,
      reuseExistingServer: false,
    },
  ],
});
