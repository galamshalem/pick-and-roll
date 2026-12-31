# Pick & Roll: backend

FastAPI and SQLite, managed with uv (Python 3.12). The API is described in
[`../openapi.yaml`](../openapi.yaml), and the game rules in [`../PLAN.md`](../PLAN.md).
Run every command from `backend/`.

## Run

```bash
uv sync
SAMPLE_DATA=true uv run uvicorn app.main:app --port 8200   # offline demo
uv run uvicorn app.main:app --port 8200                    # real games from ESPN
```

The API is at <http://localhost:8200/api>, with docs at <http://localhost:8200/api/docs>.
There is no CORS setup: the frontend must call `/api` on its own address, through a proxy.

| Setting | Default | |
|---|---|---|
| `DATABASE_DIR` | `data` | Folder of the database: `pick-and-roll.db`, or `sample.db` with sample data |
| `DATABASE_PATH` | | One file for the database, instead of the folder and its two names |
| `SAMPLE_DATA` | `false` | Load the sample games at startup; ESPN is never contacted |
| `REFRESH_ENABLED` | `true` | Update games in the background, make forecasts and the daily backup |
| `REFRESH_SECONDS` | `60` | Time between updates of today's games (at least 15) |
| `COOKIE_SECURE` | `false` | Set to `true` behind HTTPS |
| `SESSION_DAYS` | `30` | How long a login lasts |
| `TRUST_FORWARDED_FOR` | `false` (`true` in the image) | Take a visitor's address from `X-Forwarded-For`. Only when nothing but our own web server can reach the backend |
| `TEST_REGISTRATIONS_PER_HOUR` | `30` | **Only for automatic tests**, which register many users from one address |

## Container

`docker compose up --build` in the main folder runs the whole app. Only the backend's image:

```bash
docker build -t pick-and-roll-backend .
```

- The database is in `/data` (`DATABASE_DIR`), which should be a volume. The server runs as user 10001, who can write only
  there and in the temporary folders.
- `.dockerignore` lists what may enter the image. **A new kind of file must be added there**, or the image won't have it.
- One process on port 8200. Don't start more: the refresh and the bot run inside it.
- Stopping takes up to 7 seconds, also while ESPN doesn't answer: 3 for open requests, then 3 for the background threads
  to finish saving. **Give it 10** (`stop_grace_period: 10s` in Compose, `docker stop -t 10`): some versions of Docker
  kill after 3 seconds if you don't say so. It exits with 0 as the container's first process, so without `init: true`.
- The commands on this page work inside it too, for example `docker compose exec backend python -m app.sample finish ...`.

## Accounts

Registering takes an email address, a username and a password; logging in takes the address and the password.
The address is saved in lower case, so capitals don't matter. Only the user's own account answers
(`/api/auth/register`, `/login` and `/me`, which also give the day it was made) contain it, and it is never logged. The app doesn't send email, so an
address isn't confirmed and a forgotten password can't be reset.

`POST /api/auth/password` changes the password and asks for the current one. The session that asks stays logged in, and
all the user's other sessions end.

A database from before email login is upgraded at the next start and keeps its users, picks and sessions. Its old
accounts have no address: they stay logged in until their session ends, but can't log in again.

### A forgotten password

The app can't send one, so whoever runs the server makes a new one. It works while the app runs:

```bash
uv run python -m app.set_password                        # local
docker compose exec backend python -m app.set_password   # Docker
```

It asks for the email address, shows a new password once, and ends all logins of that person, who can then choose
their own on the Account page. (The address can also be an argument, but then the shell remembers it.)
If the app tells them "Too many attempts", the new password works only after that wait: 15 minutes, or up to an hour after
50 wrong tries. `docker compose restart backend` ends all waits at once.

## Backups

With real games, the running app makes a backup once a day in `backups/` beside the database, and also soon after the
start if the last one is over a day old. The rules are in `docs/spiral.md`, step 4.9, and the code in `app/backup.py`,
`app/restore.py` and `BackupMaker` in `app/refresh.py`.

| | Local, in `backend/` | Docker, in the main folder |
|---|---|---|
| Make one now | `uv run python -m app.backup` | `docker compose exec backend python -m app.backup` |
| List them | `uv run python -m app.backup --list` | `docker compose exec backend python -m app.backup --list` |
| Restore one | stop the app, then `uv run python -m app.restore NAME` | see below |

```bash
docker compose stop backend
docker compose run --rm backend python -m app.restore NAME
docker compose start backend
```

A file on this computer goes in through standard input. Nobody can be asked then, so without `--yes` it only checks the
file and says what is in it. Always use `-T` here: a terminal in between, as some versions of Docker make one, would damage the file:

```bash
docker compose run --rm -T backend python -m app.restore - --yes < pick-and-roll-20261229T095425Z.db
```

- **Which database:** the one of `SAMPLE_DATA`, `DATABASE_DIR` and `DATABASE_PATH`, as for the app. Sample data and real
  games can't be restored over each other.
- **Names:** `pick-and-roll-<UTC time>.db`, so they sort by time. The newest 14 are kept, and those made by hand count too.
  Only files with exactly such a name are ever deleted.
- **What is in it:** everything except the logins. It still holds emails and scrambled passwords, so keep it private.
- **Restoring** refuses a file that is damaged, from another app or from a newer version of this one. An older one is
  upgraded at the next start.
- **The database of before** is kept as `...-before-restore.db`, and can be restored in the same way. A damaged one is kept
  unchanged as `...-as-it-was-before-restore.db`, with its logins. These are never deleted by themselves.
- **Is the app running?** The app and the commands hold a lock (`flock`) on `<database>-lock`. They share it, so a second
  server or command works as before, but restoring needs it alone. It ends with the program, also when that is killed, and
  works between containers on one volume, but not between computers. Never delete that file.

## Limits on guessing

`app/limits.py`. The numbers and the reasons are in `docs/spiral.md`, step 4.8. After too many tries the answer is 429
`too_many_attempts`, with the wait in the message and in `Retry-After`.

- A try takes its place before the password is checked and gives it back when it was right, so tries at the same moment
  count too. A refused try isn't counted and checks nothing.
- The counts are in memory, under a short code instead of the email or address, and are forgotten when their time is
  over. Each limit remembers at most 10,000 names. When it is full, those with the fewest tries go first.
- An IPv6 address counts for its whole /64, which is what one home gets.
- **Passwords:** two are calculated at once (64 MB each), and 30 can wait, for at most 5 seconds. Others get a 503
  `backend_unavailable` right away. Whoever waits holds no thread, no database connection and no place (see below).
- **The address** is that of the connection, or the one Caddy reports if `TRUST_FORWARDED_FOR` is on. Started by hand,
  uvicorn itself also believes that header from this computer, unless it gets `--no-proxy-headers`.

## Many requests at once

A request keeps its database connection between its steps, and each step needs one of the server's 40 threads. With 80
at once, all 40 threads waited for a connection, and the requests that had one got no thread to finish: after 30 seconds
they failed with a 500. A larger pool only moves that number.

- **Three requests** use the database at once (`database_line` in `app/main.py`), and the rest wait in line without a
  thread or a connection. More places are slower, because Python runs one thread at a time: 150 pages at once took 3.6
  seconds with 3 places and 12 with 8. Nobody waits for a connection any more, also not the background threads.
- **Too busy:** after 20 seconds in line, or with 1,000 waiting, the answer is a 503 `backend_unavailable`. That comes
  before the work starts or after a slow wait in which nothing is saved, so a refused pick is never saved. It is also the
  answer when another program holds the write lock for 10 seconds.
- **Slow things give their place back** with `async with without_database(db):` calculating a password, receiving and
  decoding a picture (20 can wait for that), and waiting for ESPN on a player page. The place is also free before the
  answer is sent, so a slow reader holds nothing. Use it for everything new that waits for something else.
- **One address** can have 100 requests open (`OpenRequests` in `app/limits.py`), because a class or a home shares one.
  More get a 503 `backend_unavailable` right away. It is the same address as in "Limits on guessing", so a header can't
  change it. A request counts until its answer is sent. If a visitor hangs up while waiting in line, it counts until
  its turn, because it also still has its place in the line. `/api/health` isn't limited.
- **`/api/health`** has its own line, so Docker gets its answer when the app is busy.
- A pick still counts from the moment it is saved: waiting in line past the tip-off is too late.

## Test

```bash
uv run pytest
uv run ruff check .
uv run ruff format --check .
```

The tests don't use the network, and check every API answer against `openapi.yaml`.

## Import games and team pages

The running app keeps everything up to date:

| Data | How often |
|---|---|
| Today's games | every `REFRESH_SECONDS` |
| The months around today | every 6 hours, and at midnight in New York |
| This season's earlier months | once, then every week for corrected results |
| This season's later months, to April | once, the nearest first, then every week. After failures at most once a day |
| Injuries | every 15 minutes, and every 5 in the hour before a tip-off |
| The 30 rosters, so that a trade shows soon | every hour, 2 seconds between requests |
| The league's list of transactions, after the rosters | every hour |
| Season averages | every 6 hours |
| How each finished game went | when it is over, then every 30 minutes until ESPN's report is there, and once more after 8 hours. Older games once, one every 10 seconds |
| Career totals for the all-time lists | once a day after 12:00 UTC, about 30 players, one every 10 seconds |
| Whether a player without a team has retired | once a week, one every 10 seconds, after the career totals |

Months are imported one at a time, 2 seconds apart. Restarting doesn't ask for months or team data
again before they are due. After a failure the app waits 1 minute,
then 2, 4 and so on, up to an hour (15 minutes for months and
injuries, 5 for injuries in the hour before a tip-off). A broken roster waits alone, but once two different ones fail in
a row, all rosters wait together, because then ESPN itself is down. To import once (dates are US Eastern):

```bash
uv run python -m app.espn 2026-12-25          # a day
uv run python -m app.espn 2026-10 2026-11     # months
uv run python -m app.espn teams               # injuries, averages and rosters; about a minute
```

Importing again is safe. Preseason and All-Star games are left out, and so are games whose two teams aren't known yet.

ESPN marks a game whose time isn't known (`timeValid`) and sends a made-up time. Such a time would close the game for good
at the wrong moment, so a new game waits for its real time, and one we already have is "postponed" until then: it keeps
its picks and opens again. On December 29, 2026 all 489 games from February to April had a time.

## Player pages

`GET /api/players` lists every player who has a page, by name, for the search on the Teams page. It only reads our
own database.

`GET /api/players/{id}` answers for the same players: those on a current roster, and some on none. Team, number, position and availability come from our
own data. The career (`app/careers.py`) is fetched from ESPN on the first visit, with four requests at the same time,
and kept for 12 hours in the table `player_careers`.

- **Players on no roster** keep their page (`app/former_players.py`, table `former_players`), marked `no_team` or `retired`,
  without a team and an availability. These are all who leave a roster from now on, all who played this season, and the
  players of our all-time and All-Star lists. Nobody is looked for until all 30 rosters were read within a day, so a new
  database doesn't show the whole league without a team. As soon as a roster has the player again, that counts.
  - `retired` only if ESPN says "Inactive". It says "Free Agent" also for players in other leagues. The word comes with every
    career, and otherwise once a week, first 2 hours after the player left.
  - Their last team gets an end year in the answer: the year in which the last season they played ended, or
    began if it is still going on. That is how ESPN writes it, but sometimes later. The saved career stays as it was, so this is undone when the player signs.
- If one of the four fails, nothing is saved: the page shows the older copy with its own time, or `career: null`. That
  player isn't asked for again for a minute.
- One fetch per player at a time, two players at once and at most 8 running or in line. A visitor waits up to
  12 seconds, and at most 15 visitors wait. Beyond that the page answers at once with what we have. A late answer is
  still saved for the next visit.
- **Titles:** ESPN doesn't have them. A player has one when he played for that season's champion in the playoffs. The
  champions are a fixed list in `app/champions.py`: **add a line after the Finals each June.**
- **All-time places** (`all_time`): the top ten in three-pointers, points, rebounds and assists, regular season only.
  ESPN's own all-time lists are wrong, so `app/leaders.py` has the first 50 of each list from Wikipedia. **Read them
  again each summer.** Players in them who are on a roster get their newest totals from ESPN, once a day after 12:00 UTC,
  when the night's games are over, and with every visit that fetches a career. The table `player_totals` keeps them,
  also when a player leaves the league. ESPN's answer doesn't say whose it is, so a total that is more than 25 lower than
  the last one, or higher than anybody can make in that time, is refused, and the older ones stay (`app/all_time.py`).
  A saved career that is older than these totals is fetched again on the next visit, so that the page shows one number.
  That visitor waits up to 2 seconds and then gets the saved copy.
- **All-Star** selections are a fixed list by season in `app/all_stars.py`: **add a line each February.** They are added when
  the page is answered and not to the saved career, so a new line counts at once.
- Players are matched by ESPN's id in both lists, never by name: some sons have the names of their fathers.
- **Teams of a career** have the id of the team today (`TEAM_ID_OF_NAME` in `app/nba.py`, with former names such as
  Seattle SuperSonics), worked out when the page is answered. An unknown name has none.
- **Nicknames** are a list of our own in `app/nicknames.py`, by ESPN id.
- `seasons_played` counts regular seasons with a game. ESPN's "10th Season" also counts years a player missed.
- **Awards** from college are marked `college` and come last. An award of a league we don't know counts as not college,
  and is logged.
- An odd detail, such as an unreadable height, becomes null. Stats that can't be read count as a failed fetch, because
  a missing season would give wrong totals and titles. Both are logged.

## Leagues

`app/leagues.py`. Anyone can create a league and gets an invite code. The rules are in `docs/spiral.md`, steps 3.1
and 3.3.

- **Table:** all of a member's picks are scored first, so a game gives the same points as in My picks. Only then are the
  games left out that tipped off before the league was created, so everybody starts at 0, the Sixth Man too (step 5.8).
  When a pick was made and when somebody joined don't matter. A postponed game counts by its new tip-off.
- **The Sixth Man** picks every game it has a forecast for, and is scored by the same code.
- **Friends' picks** appear when the game is `revealed` (`app/reveal.py`), like the bot's forecast: once it has reached its
  tip-off, and also if it is postponed or cancelled after that. Until then the answer is 409 `not_started`, also for a
  game that was postponed or cancelled before its tip-off.
- **Limits** (20 people in a league, 20 leagues for a person) are checked while holding the database's write lock, so they
  hold when two requests arrive together.
- **The manager** can rename and delete the league. It is the member who joined first, worked out from `joined_at` and
  not stored: the creator, until they leave.
- **Leaving** deletes the league when nobody is left. Every change checks its rules after taking the write lock, so two
  requests together can't leave a league without members. Picks are never changed.
- Someone who isn't a member gets the same 404 as for a league that doesn't exist.
- **Picture** (`app/pictures.py`, step 4.6): Pillow makes a new WebP from the middle of the upload, so the file itself and
  what is hidden in it, like the place of a photo, are never kept. It is 640 by 640 (step 5.9), or as large as the
  upload's shorter side if that is less. Pictures from before step 5.9 are 256 by 256. The content decides what is a
  picture, not the name or type that was sent. It is in its own table, `league_pictures`, and is deleted with the league.
  Only one picture is decoded at a time, because one of 12 million pixels can take some 240 MB of memory. With a limit
  of 40 million, one WebP took 700 MB (at 256 by 256).

## My stats

`GET /api/me/stats` (`app/stats.py`) counts finished picks only. The comparison with the Sixth Man leaves out games it had
no forecast for. There my points are the same as in My picks, but the bot is scored as if it had picked only these games,
so its points can differ from its row in a league.

## Sample data

`SAMPLE_DATA=true` loads 53 real games and moves them to the days around today: results for the
last three days, and games to pick today, tomorrow and the day after. Today's games close at their
tip-off times (from noon in New York), but tomorrow's are always open. Sample games never
start or finish by themselves.
All 30 team pages are included, as they were on Dec 24, 2026, with injury dates moved like the games.
To load them without starting the app:

```bash
uv run python -m app.sample
```

To start or end one sample game, for example to see the points for a pick (the away score comes first,
and the game id is in the answer of `/api/games`):

```bash
uv run python -m app.sample start GAME_ID 51 48      # live: no more picks
uv run python -m app.sample finish GAME_ID 112 104   # final: the away team won
```

Set `DATABASE_PATH` if the app uses another file than `data/sample.db`. This works while the app is running,
and the next request shows it. It changes only the status, the scores and the winner. The command
refuses a database without sample data, a tie at the end, and a game that is already final, cancelled or
postponed. `start` on a live game updates its score.

Loading the sample again, which also happens at every start with `SAMPLE_DATA=true`, puts such a game back to
scheduled, without scores or a winner. Picks and forecasts stay, so its picks wait for a result again. To keep
your results after a restart, start the app on the same file without `SAMPLE_DATA`:
`DATABASE_PATH=data/sample.db`.

`/api/health` answers `sample_data: true` for a database with sample games, also when the app was started without
`SAMPLE_DATA`. A database holds either sample or real games, never both. To start over, stop the app and delete
the database file.

- `data/sample/demo/`: the demo games. `day-1.json` is yesterday, `day+1.json` tomorrow.
- `data/sample/forecasts.json`: the bot's forecasts for all 53 games, calculated from the real games on
  their real dates (`scripts/make_sample_forecasts.py`). The sample moves games closer together, so a
  team can look as if it played yesterday when it really had a day off.
- `data/sample/details.json`: how the 28 finished games went, made by `scripts/make_sample_details.py`. Only our own result, without ESPN's text.
- `data/sample/teams/`: rosters, season averages and the injury list, without ESPN's comments.
- `data/sample/players/`: the careers of 11 players, two of them without a team, such as LeBron James (1966). The sample shows them and never
  contacts ESPN, so every other player page has `career: null`.
- `data/sample/cases/`: special cases for the tests, such as postponed and neutral-site games.
- `scripts/make_sample.py`, `make_team_sample.py` and `make_player_sample.py`: made these from saved ESPN answers,
  keeping only the fields we use.

## The bot

The bot rates teams with Elo ratings, and adds home court and back-to-back games (`app/bot/model.py`).
How it was tuned, with results, is in [data/history/README.md](data/history/README.md).

```bash
uv run python -m app.bot.history 2023-24   # import a past season (already in data/history/)
uv run python -m app.bot.tune              # search the settings again; about 5 seconds
uv run python -m app.bot.report            # check the result of the test on 2025-26
```

The test was run once, on 2026-12-24, with the settings already committed. The bot picked 68.05% of
1,230 games correctly, against 66.99% for the better record: a slight lead that could be luck.
`data/bot-report.json` holds the result, and `GET /api/bot/report` serves it (404 `not_measured`
without the file). Running the last command again checks for the same result. It refuses to replace
the report when the settings differ. That season may not be used for tuning; it only serves as past
results for this season's forecasts.

- Forecasts for a US Eastern date use only results from earlier dates.
- "Better record" means the higher win percentage. A team that hasn't played counts as 50%.

### Forecasts for real games

The running app makes them (`app/bot/forecaster.py`), in a thread of its own:

- **When:** on the game's own US Eastern date, once every earlier game is finished, postponed or
  cancelled. If one still isn't an hour before tip-off, the forecast is made without its result; the
  game still counts for rest.
- **Once:** saved before tip-off, never changed and never added later. A postponed game keeps its own.
- **Only with the whole season:** every month since October must be imported completely, the current one
  on the same day or later, and every past season must be in `data/history/`.
- The ratings are worked out again each time from the history files and this season's games, by the
  code that was tested. `app/bot/reasons.py` turns the parts into short sentences.

To see why a game of today has no forecast, look for `No forecasts:` in the server's log, or run this
with the same `DATABASE_PATH`. It changes nothing:

```bash
uv run python -m app.bot.forecaster
```

If it says that months are missing, the app keeps trying, or import them yourself, for example
`uv run python -m app.espn 2026-10 2026-11`. With `REFRESH_ENABLED=false` no forecasts are made.
After this season, its results must be added to `data/history/` before the bot can forecast the next one.

## How it works

- `app/espn/` is the only package that contacts ESPN. `app/refresh.py` calls it from two threads, one
  for games and one for team pages, so requests never wait and slow rosters don't delay scores.
  Only the first visit to a player page waits, with strict limits (see Player pages).
  Saved data stays available when ESPN fails.
- **Availability:** a player who is not on the injury list is `available` only once a list has loaded;
  before that everyone is `unknown`. An empty list, or one with a player we can't identify, is refused
  and the old list stays, with its old `injuries_updated_at`.
  Once a player has missed a game, ESPN keeps "Out" while the next one is still undecided, and says that only in
  `fantasyStatus` ("GTD"). We show `questionable` if the expected return is on or before the team's next game, and `out`
  otherwise. This is worked out for every answer, because the next game changes at each tip-off.
- **Absences** (`app/absences.py`): for a player who is `out`, the regular-season games of his team that he has missed.
  It is worked out for every answer from the details of the season's games, and asks ESPN nothing.
  - ESPN's box score says `COACH'S DECISION` for a healthy player on the bench, but now and then also for an injured one. So
    it only delays the beginning: games on the bench right after his last one, or from the start of the season, are not
    missed. The first game in which he neither played nor sat there starts the absence, and then every game counts until
    he plays.
  - Traded while out: the old team's games before the move and the new team's after it, if we know when it was.
    Otherwise only the games of the team now.
  - A finished game whose details we don't have doesn't count during its first day, like one that is still on. An older one
    that he may have played in makes `absence` null.
  - Games that were read before the bench was kept are read again for that, one every 10 seconds and only when nothing
    else is due. Everything else we know of them stays as it is. Until then a game on the bench counts as missed.
  - The sample makes up who played, from the averages and the injury list.
- **Images:** `logo_url` and `photo_url` are links to ESPN, built in `app/images.py` from the team's
  abbreviation and the player's id. The server never fetches or stores the images.
- **Players** are matched by ESPN id. A player has one team, so a trade moves them.
- **Points are not stored.** `app/scoring.py` works them out from picks, results and forecasts, so a
  corrected result fixes everything that depended on it. One walk through a person's picks (`score_picks`) gives the
  points, the streak and the running total of each, and `sources` in My picks adds up the same points.
  `GET /api/me/picks?earned=true` lists only the picks that gave points. Its `points` and `sources` stay those of all.
- **A day without games** (`has_schedule` in `GET /api/games`): we know there are none from the first to the last game we
  have, and in every month that was imported completely. After today that needs a later game, because the play-in and
  playoffs aren't scheduled until April. For other dates the app says that it has no information, and
  asking for one never contacts ESPN. In the sample data today always counts as known.
- **Trade news** (`GET /api/trades/news`) comes from comparing each new roster with the saved one (`app/moves.py`), because
  ESPN's list of transactions can be a day late. A player who changes teams, directly or after at most a day on no roster,
  was traded, unless the list says waived, claimed or signed. If a roster hadn't been read for a day, the list must
  confirm the trade. Moves within two hours that share a team are one trade. It shows once the rosters of all its teams, and
  the list, were read again; without a list that takes two hours longer. A move that is undone within two days disappears, and
  comes back in the same trade if the rosters were only old for a while. A player who is found later makes a new `version` of
  the trade, which is news again. The X closes only the version that was on the screen.
  From July to September, when many players are released and signed within a day, a move counts only when the list confirms it.
  From the list we only keep whether it was a trade, with draft picks or with cash, never its text. A signing that the list doesn't have yet can show as a trade until it does.
  What a user closed is saved in `trades_closed`, so it is closed on every device.
- **The recap** (`GET /api/recap`) shows what was saved from ESPN's summary of each finished game (`app/espn/summaries.py`).
  The best player is the one with the highest Game Score. If the periods don't add up to the result, there are no details
  until they do. A comeback or a late winner is left out if a play is missing, because then we can't be sure.
- **Hurt and left the game** (`app/espn/exits.py`): the plays don't say it. We look in two of ESPN's texts, its report of the
  game and the injury list, and keep only the player and the body part. When it isn't clear who left, or whether it was this game,
  nothing is saved, so an injury can be missing. What the injury list said stays in `exit_reports` after the list has changed.
- **Records before a game** (`app/records.py`) are counted from earlier regular-season games. Where
  our history is incomplete, ESPN's record without the game's own result is used. The NBA Cup final
  doesn't count.
- **Places in East and West** (`GET /api/teams`) use the same count as the team pages, up to now, and are worked
  out on every request, so a new or corrected result shows at once. Teams are ranked by winning percentage,
  and then by the NBA's rules for ties, which are in `app/standings.py` with our choices. Teams that they can't separate
  share a place. If our results don't add up to the teams' records, no tie is broken. A test compares nine ties at the
  end of real seasons with the NBA's own order. The conferences and divisions are in `app/nba.py`.
- **All games of a team** (`GET /api/teams/{team_id}/games`) are those of the newest season we have games of.
  `is_complete` is true once October to April were all imported.
- **Postponed games:** ESPN gives the makeup game a new id. We keep the original game and its id, so
  picks stay on it, and update it from the new one. It is found by ESPN's note "Makeup from Jan 8".
  A game postponed before its tip-off takes no new picks until it is scheduled again. One postponed after it never does.
- **Closed for good:** `app/reveal.py` alone decides whether a game has reached its tip-off. `games.revealed` remembers
  it: an import sets it before it overwrites the time or status, by the server's clock, and it is never taken back. A pick
  and an import wait for each other (`lock_for_writing`). Only loading the sample data starts over.
  If the app was off, or our copy was old, when the saved tip-off time passed, a game that was really moved or postponed
  in time is closed too. We can't tell whether its answers were shown, so this errs on the safe side on purpose.
