# Agent log

Each task given to a sub-agent, what it returned, and any fixes sent back.

## Turn 1: core game (2026-12-24)

Both agents were started at the same time from the same commit.

- **backend-dev:** accounts, ESPN import, sample data, games, picks, scoring.
- **frontend-dev:** login and register, Tonight page and pick cards, using mock data from the contract.

**Returned**

- backend-dev: all nine endpoints asked for, 172 tests passing. Reported that ESPN gives rescheduled games a new id, and handled it.
- frontend-dev: all screens asked for, 51 tests passing. Reported that postponed games were unclear in the contract, and
  that the two sides used different ports.

**Main agent's review**

- Re-ran every check, read the main backend modules, and confirmed that the unfamiliar `httpx2` package is genuine.
- Settled the postponed-game rule in the contract.
- Tried both sides together in a browser, and the pages at 320px wide. No problems found.

**Sent back**

- backend-dev: refuse new picks on postponed games; use port 8200 in the README. Fixed, 173 tests passing.

## Turn 2, step 2.1: team pages (2026-12-24)

Both agents were started at the same time from the same commit.

- **backend-dev:** rosters, player averages and injuries from ESPN, the two team endpoints, offline sample.
- **frontend-dev:** team list, team page and links from game cards, using mock data from the contract.

**Returned**

- backend-dev: the imports, both endpoints and the offline sample, 244 tests passing. Compared an injured, a questionable and a
  healthy player with ESPN's own data.
- frontend-dev: all screens asked for, 72 tests passing. Said that the layout had not been seen in a browser.

**Main agent's review**

- Re-ran every check, read the import and refresh code, and ran the refresh against the real feed, which the agent had not done.
- Found two layout problems in the browser that no test had caught.

**Sent back**

- frontend-dev: stat headings broke in half on a computer; on a phone the controls hid the players. Both fixed and
  checked in the browser.

## Turn 2, step 2.2: the bot, measured (2026-12-24)

- **backend-dev, part 1:** past seasons, ratings, choosing the settings on 2023-24 and 2024-25, the report command. Told not to
  fetch or look at 2025-26.
- **frontend-dev:** the bot report page, using mock data from the contract.
- **Main agent:** commit the settings, then run the test once.
