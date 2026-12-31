# Pick & Roll

Predict tonight's NBA games, compete with friends, and try to beat the bot (the "Sixth Man").
Points only: no money, no betting odds.

## Rules of the game

1. Each game day shows the NBA schedule. You choose a winner and press **Lock in**.
2. A locked pick is final. It must be locked before tip-off, by the server's clock.
3. The bot's pick, win chance and reasons appear only after you lock in, or after tip-off.
   This stops people from copying the bot.
4. Friends' picks are visible only after tip-off.
5. A game that has reached its tip-off is closed for good, because the answers have been shown. If it is then delayed, or postponed and
   played on another day, it takes no new picks, from people or the bot. Picks already made stay and are scored, and what was shown stays visible.

| Event | Points |
|---|---|
| Correct pick | 10 |
| Upset bonus: correct, and the bot gave your team less than a 40% chance | +5 |
| Heat Check: third correct pick in a row, and every correct one after it | +2 |
| Wrong pick, or no pick | 0 |

- Streaks follow tip-off time, then game id. A wrong pick ends a streak; a skipped game does not.
- Cancelled games are void: no points and no effect on streaks. A postponed game keeps its
  picks and is scored when it is played, but takes no new picks until it has a new date (and none at all under rule 5).
- **You vs. the bot** compares only games you picked, so skipping games is fair.
- A league starts at 0 for everybody, the bot too: its table counts games that tip off after the league was created. The bot has its own row.
- A league table ranks by points. Beside them it shows how many finished picks they came from and the percentage correct.

## Team pages

Open any team, from the team list or by pressing its name on a game card, to see every player on the roster:

- **Season averages:** games, minutes, points, rebounds, assists, steals, blocks, and FG / 3P / FT percentages.
  A player who hasn't played yet shows "No games yet", not zeros.
- **Availability**, with the reason, expected return and time of the last update:

| We show | ESPN's label | Meaning |
|---|---|---|
| Available | not on the injury list | Expected to play |
| Questionable | Day-To-Day | Might play; decided close to the game |
| Out | Out | Not playing: injured, ill or personal reasons |
| Unknown | anything else, or no injury report loaded yet | We don't know, so we don't guess |

You can check this before locking a pick. The first version of the bot does not use injuries, because we have
no past injury reports to test it on. That is your edge over the bot, and the app should say so.

## Technology

- Backend: Python, FastAPI, SQLite, pytest, ruff, managed with uv
- Frontend: React, TypeScript, Vite, Vitest, Playwright
- Docker Compose to run everything

## Who does what

| | Folder | Owns |
|---|---|---|
| `backend-dev` agent | `backend/` | Data import, bot, scoring, accounts, leagues, API tests |
| `frontend-dev` agent | `frontend/` | All screens, mock API, component tests |
| Main agent (you + Claude) | everything else | `openapi.yaml`, Docker, end-to-end tests, integration |

`openapi.yaml` is the contract. Neither sub-agent edits it: they report the change they need, the
main agent updates the file and tells both.

## Data source (checked 2026-12-24)

| Source | Result |
|---|---|
| ESPN scoreboard feed | Works without a key: past, live and upcoming games. **Main source** |
| balldontlie | Needs a free key; the free tier is reported as 5 requests a minute. **Backup** |
| NBA.com feeds | Refused or timed out from this computer. Not used |

`https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=YYYYMMDD`

- For past seasons, ask for a whole month: `?dates=202601&limit=300` returned 237 games. Date ranges
  (`20260101-20260131`) fail with a 400.
- Team pages (all checked, no key):
  - Rosters: `.../nba/teams/{id}/roster`
  - Injuries, whole league in one request: `.../nba/injuries`
  - Player averages, whole league in one request: `https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/statistics/byathlete?limit=1000&season=2027&seasontype=2&isqualified=false`.
    Without `isqualified=false`, players with few games are missing. `season` is the year the season ends.
  - How a finished game went (periods, box score, plays, report): `.../nba/summary?event={id}`, one game per request.
  - Refresh injuries every 15 minutes, every 5 in the hour before a tip-off, and rosters and averages a few times a day.
  - A roster's own `status` says "Active" even for injured players. Use the injury list instead.
  - Build the reason from the short fields (side, body part). Don't copy ESPN's written news comments.
- The ESPN feed is unofficial and undocumented, so it can change without warning. Before relying on
  it, check ESPN's terms and whether the class allows it.
- Only one backend module talks to ESPN. Everything else reads our own database.
- A saved sample set (`backend/data/sample/`) lets the tests and the class demo run offline.
- **Trap:** the win-loss record on a finished game already includes that game. Using it to test the
  bot would leak the answer. Work records out from earlier games only.
- Times are in UTC. An NBA "game day" is the US Eastern date, so late games fall on the next day in
  UTC. The app shows tip-off in the user's own time zone.

## The bot

Start simple, then improve only if the numbers get better.

1. An Elo rating per team, updated after each game, pulled partly back to average between seasons.
2. A home-court bonus (none at neutral sites).
3. A rest adjustment, including playing on back-to-back nights.

Tune on the 2023-24 and 2024-25 seasons, then test **once** on 2025-26. Report accuracy and Brier score
(how good the percentages are) against two baselines: always pick the home team, and always pick the
team with the better record so far. The bot's forecast is made on game day, stored before tip-off and never rewritten;
the exact rules are in `docs/spiral.md`, step 2.3.

## Schedule

Submission is due **Monday 18 January 2027**. The course's automatic check asks for commits on at least 5 different days
over at least 2 weeks. The class dates still have to be added here. Each turn is described in `docs/spiral.md`.

| When | Turn | Backend | Frontend | Main agent |
|---|---|---|---|---|
| 24 Dec | 1. Core game (done) | Accounts, import, picks, scoring | Login, Tonight, My picks | Contract, integration |
| 24 - 25 Dec | 2. Team pages and bot | The bot and its report; rosters, stats, injuries | Team pages, bot report | First end-to-end test |
| 26 Dec - 2 Jan | 3. Leagues and stats | Leagues, standings, stats | Leagues, My stats | Try the table with several accounts |
| 3 - 10 Jan | 4. Online for friends | Limit on login attempts, backups, a command that sets a new password | Production build | Docker, HTTPS, its own small server, real friends |
| from 30 Dec | 5. Reasons to come back | Results of the last night, two members compared | Last night's recap, you against a friend | Contract, review |
| 11 - 16 Jan | Finish | Fixes | Fixes | One-command run, README, demo |
| 17 Jan | Spare day | | | Submit |

**Chosen by the owner on 30 December, for 7 January or later, after the app is online:**

- **Last night's recap:** moved to 30 December, and now a page instead of a window: points in each quarter, the best player of each team, unusual events, and
  my own result, with all earlier days. Done; see step 5.1 in `docs/spiral.md`.
- **You against a friend:** press a name in a league to compare our records on the games we both picked, and see where we disagreed. It never shows a friend's pick before
  the game has reached its tip-off.

**Only if there's time:** badges, a Crunch Time countdown, a bot that uses injuries.

## Proof of the two-agent work

- Keep both agent files in the repository.
- Commit each finished task on the day it is done. Prefix commits with `backend:`, `frontend:` or `main:`.
- Keep `docs/agent-log.md`: each task given to an agent, what it returned, and any fixes sent back.
