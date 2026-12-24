# Pick and Roll: backend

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

## Import games

The running app loads the months around today and then keeps today's games up to date. To import
other dates (US Eastern):

```bash
uv run python -m app.espn 2026-12-25          # a day
uv run python -m app.espn 2026-10 2026-11     # months
```

Importing again is safe. Preseason and All-Star games are left out.

## Sample data

`SAMPLE_DATA=true` loads 53 real games and moves them to the days around today: results for the
last three days, and games to pick today, tomorrow and the day after. Today's games close at their
tip-off times (from noon in New York), but tomorrow's are always open. Sample games never finish.
To load them without starting the app:

```bash
uv run python -m app.sample
```

A database holds either sample or real games, never both. To start over, stop the app and delete
the database file.

- `data/sample/demo/`: the demo games. `day-1.json` is yesterday, `day+1.json` tomorrow.
- `data/sample/cases/`: special cases for the tests, such as postponed and neutral-site games.
- `scripts/make_sample.py`: made both from saved ESPN answers, keeping only the fields we use.

## How it works

- `app/espn.py` is the only module that contacts ESPN. `app/refresh.py` calls it from its own
  thread, so requests never wait, and saved games stay available when ESPN fails.
- **Points are not stored.** `app/scoring.py` works them out from picks, results and forecasts, so a
  corrected result fixes everything that depended on it.
- **Records before a game** (`app/records.py`) are counted from earlier regular-season games. Where
  our history is incomplete, ESPN's record without the game's own result is used. The NBA Cup final
  doesn't count.
- **Postponed games:** ESPN gives the makeup game a new id. We keep the original game and its id, so
  picks stay on it, and update it from the new one. It is found by ESPN's note "Makeup from Jan 8".
  A postponed game takes no new picks until it is scheduled again.
- The bot isn't built yet. The `forecasts` table is ready, and `bot` is null without a forecast.
