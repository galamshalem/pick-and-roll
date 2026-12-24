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
| `DATABASE_PATH` | `data/pick-and-roll.db` | `data/sample.db` with sample data |
| `SAMPLE_DATA` | `false` | Load the sample games at startup; ESPN is never contacted |
| `REFRESH_ENABLED` | `true` | Update games in the background |
| `REFRESH_SECONDS` | `60` | Time between updates of today's games (at least 15) |
| `COOKIE_SECURE` | `false` | Set to `true` behind HTTPS |
| `SESSION_DAYS` | `30` | How long a login lasts |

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
| The months around today | every 6 hours |
| Injuries | every 15 minutes |
| Season averages, and the 30 rosters | every 6 hours, 2 seconds between requests |

Restarting doesn't ask for team data again before it is due. After a failure the app waits 1 minute,
then 2, 4 and so on, up to an hour (15 minutes for injuries). To import once (dates are US Eastern):

```bash
uv run python -m app.espn 2026-12-25          # a day
uv run python -m app.espn 2026-10 2026-11     # months
uv run python -m app.espn teams               # injuries, averages and rosters; about a minute
```

Importing again is safe. Preseason and All-Star games are left out.

## Sample data

`SAMPLE_DATA=true` loads 53 real games and moves them to the days around today: results for the
last three days, and games to pick today, tomorrow and the day after. Today's games close at their
tip-off times (from noon in New York), but tomorrow's are always open. Sample games never finish.
All 30 team pages are included, as they were on Dec 24, 2026, with injury dates moved like the games.
To load them without starting the app:

```bash
uv run python -m app.sample
```

A database holds either sample or real games, never both. To start over, stop the app and delete
the database file.

- `data/sample/demo/`: the demo games. `day-1.json` is yesterday, `day+1.json` tomorrow.
- `data/sample/teams/`: rosters, season averages and the injury list, without ESPN's comments.
- `data/sample/cases/`: special cases for the tests, such as postponed and neutral-site games.
- `scripts/make_sample.py` and `scripts/make_team_sample.py`: made these from saved ESPN answers,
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
the report when the settings differ, and nothing else may open that season.

- Forecasts for a US Eastern date use only results from earlier dates.
- "Better record" means the higher win percentage. A team that hasn't played counts as 50%.

## How it works

- `app/espn/` is the only package that contacts ESPN. `app/refresh.py` calls it from two threads, one
  for games and one for team pages, so requests never wait and slow rosters don't delay scores.
  Saved data stays available when ESPN fails.
- **Availability:** a player who is not on the injury list is `available` only once a list has loaded;
  before that everyone is `unknown`. An empty list, or one with a player we can't identify, is refused
  and the old list stays, with its old `injuries_updated_at`.
- **Players** are matched by ESPN id. A player has one team, so a trade moves them.
- **Points are not stored.** `app/scoring.py` works them out from picks, results and forecasts, so a
  corrected result fixes everything that depended on it.
- **Records before a game** (`app/records.py`) are counted from earlier regular-season games. Where
  our history is incomplete, ESPN's record without the game's own result is used. The NBA Cup final
  doesn't count.
- **Postponed games:** ESPN gives the makeup game a new id. We keep the original game and its id, so
  picks stay on it, and update it from the new one. It is found by ESPN's note "Makeup from Jan 8".
  A postponed game takes no new picks until it is scheduled again.
- The bot doesn't forecast upcoming games yet. The `forecasts` table is ready, and `bot` is null
  without a forecast.
