# Pick & Roll: frontend

This project is not connected to the NBA. Team logos and player photos belong to their owners: the app links to
them at the addresses the API gives, and the repository holds no copies.

React, strict TypeScript and Vite. Needs Node 22.12 or newer. The API contract is
[`../openapi.yaml`](../openapi.yaml).

```bash
npm ci
npm run dev:mock    # http://localhost:5210 with made-up data, no backend needed
npm run dev         # http://localhost:5210 against the backend on http://localhost:8200
API_PROXY_TARGET=http://localhost:9000 npm run dev   # another backend

npm run lint        # ESLint and Prettier (npm run format fixes the formatting)
npm run typecheck
npm test
npm run test:e2e    # the whole app in a real browser, see below
npm run build       # production build in dist/
npm run api:types   # regenerate src/api/schema.d.ts after openapi.yaml changes
npm run api:check   # fails if schema.d.ts no longer matches openapi.yaml
```

`/api` is forwarded with its path unchanged (`/api/games` stays `/api/games`). In production, the
container below serves both from one origin.

## The container

`Dockerfile` builds the pages and puts them in an image with [Caddy](https://caddyserver.com), which passes `/api` to a
container named `backend` on port 8200. `docker compose up --build` in the folder above starts both. `Caddyfile` has the rules:

- `SITE_ADDRESS` is what it answers to. The default `:8080` is plain HTTP on that port.
- `../compose.online.yaml` is for a server: HTTPS on 443, and HTTP on 80 sends visitors there. The container itself listens on
  8080 and 8443, because it isn't root. Caddy gets the certificate and renews it, and the volume `certificates` keeps it.
- Over HTTPS, `Strict-Transport-Security` tells browsers to use only HTTPS for a day. Raise it in `Caddyfile` when all works.
- To try HTTPS on your own computer, use a name that ends in `.localhost`, like `picks.localhost`. Then Caddy makes the certificate
  itself and asks nobody. Browsers warn about it, which is right.
- `X-Forwarded-For` is always the address that Caddy sees, whatever the visitor sends. The limits on guessing depend on it.
- A request to `/api` can have at most 3 MB. Above that, Caddy answers 413 with the code `too_large`.
- Files in `/assets/` are kept for a year, because their names change. Pages are checked every time. Unknown addresses
  get `index.html`, and unknown files in `/assets/` a 404.
- While the backend is away, `/api` answers 503 with the code `backend_unavailable`, and the app says that it can't reach the server.
- Pages may load only what the `Content-Security-Policy` lists. **A new source of images has to be added there.** The dev server
  doesn't send this policy, so try such a change in the container.
- Caddy runs without root rights. Its health check is `/healthz`.

## The end-to-end test

`npm run test:e2e` starts the real backend with its sample data and the production build, and goes from
registering to the points of finished games in Chromium. It needs `uv` and, once,
`npx playwright install chromium`. After that it works without the internet.

- It uses ports 5217 (web) and 8207 (API) and a new temporary database each time, so it can run while the app
  is open. It stops if one of these ports is taken.
- Games are ended with the backend's own command, `python -m app.sample`.
- The expected points in `e2e/pick-to-points.spec.ts` are worked out by hand from `../PLAN.md`. If the sample
  data or the forecasts change, the test says which case no longer fits.
- After a failure, `test-results/` has a recording. Open it with `npx playwright show-trace`.
- `E2E_BACKEND_DIR` tests another copy of the backend, for example one broken on purpose.

## The mock

The mock lives in `mock/` and runs inside the Vite dev server, only with `npm run dev:mock`. The app
itself has no mock code, so there is nothing to switch off in a production build.

- Register for an empty account, or log in with `demo@example.com` / `demo-player` for one with 50 picks.
- Every page has the "Sample games" sign, because the mock's games aren't real either.
- `/account` shows the account. A changed password lasts until the dev server restarts.
- Data is kept in memory until the dev server restarts.
- **Today** (as `demo`) has a game box of every kind:

  | Box                                                                         | Its line                                                        |
  | --------------------------------------------------------------------------- | --------------------------------------------------------------- |
  | Pistons vs Pacers, Raptors vs Cavaliers, Heat vs 76ers                      | Final, with a correct pick, a wrong one and none                |
  | Knicks vs Celtics, Bulls vs Bucks                                           | Live, picked and not                                            |
  | Nets vs Magic                                                               | Due to start: past tip-off for 30 minutes, and closed for picks |
  | Rockets vs Grizzlies                                                        | Scheduled and picked                                            |
  | Mavericks vs Thunder, Lakers vs Warriors, Blazers vs Nuggets, Spurs vs Suns | Scheduled and not picked                                        |
  | Jazz vs Timberwolves, Wizards vs Hornets                                    | Postponed, cancelled                                            |
  | Hawks vs Kings, Clippers vs Pelicans                                        | Closed for good: tipped off once, then delayed or postponed     |

  Nets at Magic, `/games/t-due`, shows "Picks are closed." and why.
  Mavericks at Thunder tips off two minutes after the server starts and is final three minutes later.
  A game's address is `/games/` and its id in `mock/api.ts`, such as `/games/t-scheduled`. Any other id
  shows an unknown game.

- **Yesterday** (as `demo`) has a correct pick, an upset, a Heat Check, a wrong pick, a skipped game,
  a missing forecast, a postponed game and a cancelled one. **Two days from now** is empty.

**Tomorrow** (as `demo`) has a picked game, Timberwolves at Thunder. Its forecast is made a minute after the
server starts, and an open page shows it within two minutes after that. The other games of later days get
theirs on game day, like the real ones.

Forecasts to check on the pages of today's games, after locking a pick where one is possible:

| Game                     | Shows                                                    |
| ------------------------ | -------------------------------------------------------- |
| Mavericks at Thunder     | 97%                                                      |
| Lakers at Warriors       | 51%, with three long reasons                             |
| Spurs vs Suns            | Exactly 50%, neutral court                               |
| Heat at 76ers            | 50.3%: a decimal where rounding would hide the favourite |
| Bulls at Bucks           | A pick against the higher-rated team                     |
| Trail Blazers at Nuggets | No forecast                                              |

The Teams page (`/teams`) has the East and the West side by side. The Hawks (15-15) and the Bucks (14-14) share
place 8 in the East, so the next place is 10. In the West the Mavericks
and the Trail Blazers share place 10, so five teams are in the play-in. Search for `ny` to see a column without a match.

All 30 teams have a page. The players are invented, with drawn portraits. The logos come from ESPN and need the internet. These teams show the special cases:

| Team                   | Address      | Shows                                                                                                                                                                                                                                |
| ---------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Golden State Warriors  | `/teams/9`   | Names to search for (Vučerić, D'Arville, Okafor-Reyes), all four availability labels, no games yet, missing percentages, a very long name, a photo that doesn't load (Theo Lindqvist), jerseys 0 and 00, missing jersey and position |
| Denver Nuggets         | `/teams/7`   | An injury report from 31 hours ago                                                                                                                                                                                                   |
| Dallas Mavericks       | `/teams/6`   | No injury report, so everyone is Unknown                                                                                                                                                                                             |
| Phoenix Suns           | `/teams/21`  | An empty roster                                                                                                                                                                                                                      |
| Portland Trail Blazers | `/teams/22`  | Averages that haven't loaded                                                                                                                                                                                                         |
| Utah Jazz              | `/teams/26`  | A logo that doesn't load, so UTAH stands in the circle                                                                                                                                                                               |
| Any other id           | `/teams/999` | An unknown team                                                                                                                                                                                                                      |

For players who are out: missed games on the Warriors, not one game played this season (Pavel Zima), one game on the Celtics (`/teams/2`), none yet on the Lakers (`/teams/13`), no game played but none missed on the Heat (`/teams/14`), and nothing
known (Sam Idowu).

A press on a player opens `/players/` and his id. The careers are made up too, in `mock/careers.ts`, and add up from
their seasons. The first visit to each takes a few seconds, as with the real source. These players show the special cases:

| Player                                | Address           | Shows                                                                                                                                            |
| ------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Marcus Vale                           | `/players/GS-1`   | Four all-time places, titles and awards, All-Star 18 seasons in a row, two nicknames, two periods at one team, a team of the past without a logo |
| Jalen Okafor-Reyes                    | `/players/GS-4`   | A trade in the middle of a season, a college award, and an all-time place shared with `/players/GS-2`                                            |
| R.J. D'Arville                        | `/players/GS-8`   | Facts that the source doesn't know                                                                                                               |
| Pavel Zima                            | `/players/GS-10`  | A career that can't be fetched, but an all-time leader                                                                                           |
| Desmond Bright                        | `/players/GS-11`  | A rookie without a game                                                                                                                          |
| Anton Brask                           | `/players/FREE-1` | Retired, and the all-time leader in rebounds                                                                                                     |
| Milo Ferrand                          | `/players/FREE-2` | Not on a team, with nothing else known                                                                                                           |
| Massimiliano Castelbianco-Montefeltro | `/players/FREE-3` | Not on a team, with a long name                                                                                                                  |

`demo` is in two leagues (`/leagues`), with friends whose picks are made up in `mock/leagues.ts`:

| League                                             | Address      | Shows                                                     |
| -------------------------------------------------- | ------------ | --------------------------------------------------------- |
| Friday night hoops                                 | `/leagues/1` | A full table. Its code is `FRDAYHPS`                      |
| The Very Serious Office Championship of Winter 26! | `/leagues/2` | A name of 50 characters, and no game that has counted yet |

`demo` manages the first, and so has "Manage the league" there: to rename it, delete it and give it a picture (kept in memory like the rest). The second is managed by a friend.

The code `PACKED22` belongs to a full league, and any other code to none. Friends' picks are on the pages of games
that have started, such as `/games/t-correct`. Nobody else picked Bulls vs Bucks, `/games/t-live`.

My stats (`/stats`) of `demo` is worked out from the same picks. A new account shows the page without finished picks.

The page about the bot (`/bot`) starts with a report where the bot wins. To see another one, open one of
these addresses in the browser and go back to the page. Every number is made up.

| Address                | Report                                                         |
| ---------------------- | -------------------------------------------------------------- |
| `/api/mock/bot/ahead`  | The bot beats both simple rules (the default)                  |
| `/api/mock/bot/behind` | The bot loses to both                                          |
| `/api/mock/bot/mixed`  | It beats one and loses to the other                            |
| `/api/mock/bot/close`  | One correct pick apart, which only shows with a second decimal |
| `/api/mock/bot/tie`    | A tie with the better record, and equal Brier scores           |
| `/api/mock/bot/none`   | Not measured yet (404)                                         |

The same way, `/api/mock/trades/some` brings the Trade news window with two trades, also after it was closed, and
`/api/mock/trades/none` (the default) takes them away.

## Where things are

- `src/api/client.ts` makes every request; `errors.ts` has the error types and their texts
- `src/api/schema.d.ts` is generated: don't edit it
- `src/auth/` holds the session and the route guards
- `src/lib/useGameDay.ts` loads a day and refreshes it every 30 seconds while a game is live or due.
  `src/lib/useGame.ts` does the same for one game, and also waits for the forecast after a pick
- `src/lib/gameLine.ts` is the line on a game box. It never uses the bot's pick
- `src/pages/TeamsPage.tsx` shows the places and the order of `GET /teams` as they come, and loads them again when
  the tab is shown again. For an older backend without `conference` it falls back to one plain list
- `src/pages/PlayerPage.tsx` shows a player's career, and `src/components/CareerStats.tsx` the numbers.
  `src/components/CareerTeams.tsx` leads from every team to its page today, and the team page back to the player.
  `src/components/AllTimePlaces.tsx` is his place in the top ten of all time, beside the name.
  `src/lib/career.ts` turns heights, drafts, places and seasons into words. Titles and numbers are never worked out here.
  Players who retired or have no team keep their page and are found in the search, with the sign of `src/components/RosterSign.tsx`
- `src/lib/playerSearch.ts` finds players by name, whatever the accents and punctuation. The Teams page searches the
  players of every team with it (`/teams?player=vale`), and loads their list only when somebody starts to search
- `src/lib/roster.ts` has the stat columns, sorting and the injury summary. Phones show one group of
  columns at a time, chosen in a select; from 1024px all numbers are visible. Availability stands under the player at every size
- `src/lib/wayBack.ts` and `src/components/WayBack.tsx` are the arrow buttons. A page has one: back to the game or team
  it was opened from, from a game to My points if it was opened there or to its box on its own day, from a team to all teams, and otherwise to Vote (`TonightPage`, the current game day)
- `src/components/PointsSummary.tsx` (My points) and `Breakdown.tsx` explain the points. Every amount comes from the server;
  `src/lib/points.ts` only says what one pick is worth
- `src/pages/PointsPage.tsx` is My points, opened from My picks: only games that earned points, with a line for every
  bonus (`src/components/EarnedRow.tsx`). `src/lib/usePicksPage.ts` loads one page of picks for both lists
- `src/pages/StatsPage.tsx` is My stats, opened from My picks. The server counts, `src/lib/stats.ts` has the words
- `src/components/TeamSearch.tsx` on Vote finds a team, and `TeamScheduleView.tsx` shows its games at `/?team=13`: the coming ones,
  or with `&show=earlier` the earlier ones. `src/lib/teamSchedule.ts` decides which is which.
  The search is beside the title where both fit, else under the day buttons (`TonightPage.tsx`); its matches lie over the page
- `src/components/TradeNews.tsx` is the window that opens by itself on any page. `src/lib/useTradeNews.ts` asks every 5 minutes, waits
  until nobody is typing, sending or in another window, and tells the server only when the X was pressed
- `src/pages/RecapPage.tsx` is Recap: how the games of a day went (`src/components/RecapGame.tsx`). The server chooses the day and the
  neighbours of the arrows. `src/lib/recap.ts` has the sentences, and `src/lib/useRecap.ts` keeps the last day while the next one loads,
  and looks for a newer day every 10 minutes
- `src/components/DayLinks.tsx` is the line under the title of a day: one day back, Today or Latest, one day on, and `Calendar.tsx`. `DayNav.tsx` is the one on Vote.
  All dates are plain text from `src/lib/dates.ts`, years 1 to 9999, and weeks start on Sunday
- `src/pages/LeaguesPage.tsx` and `LeaguePage.tsx` are the leagues. The server ranks the table. `src/components/LeagueTitle.tsx` has
  what only the manager sees: "Manage the league" (`ManageDialog.tsx`: rename, picture, delete) and the + or pencil on the picture (`PictureDialog.tsx`). Everybody can press the picture to see it large (`PictureWindow.tsx`).
  One window is open at a time. `LeaveLeague.tsx` is for everybody, and `ConfirmDialog.tsx` asks before leaving and deleting.
  `src/lib/leaguePicture.ts` makes it a small square before it is sent, which drops what is hidden in a photo. `AddLeague.tsx` is the + button and its
  window, and `LeagueBadge.tsx` the picture. `src/components/FriendsPicks.tsx`
  asks who picked what only when a game has started, because the server refuses before
- `src/lib/botReport.ts` turns the bot's results into words. It never assumes that the bot won
- `src/test/harness.tsx` runs the whole app against the mock, at a fixed time and time zone

"Today" is always the date the server returns, because a game day is a US Eastern date. `src/lib/useServerToday.ts` asks
again when it may have changed in an open tab. Points,
streaks and locks also come from the server and are never worked out here.
