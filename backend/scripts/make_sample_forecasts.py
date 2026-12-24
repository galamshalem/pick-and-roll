"""Calculate the bot's forecasts for the sample games, from the real games and their real dates.

    DATABASE_PATH=season.db uv run python scripts/make_sample_forecasts.py

The database must hold this season's real games:

    DATABASE_PATH=season.db uv run python -m app.espn 2026-10 2026-11 2026-12

Each forecast uses only results from earlier dates, and none from DAY_ZERO on: those games had not
been played when the sample was made. They still count for rest, as the schedule was known.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select  # noqa: E402

from app.bot.forecaster import calculate  # noqa: E402
from app.bot.reasons import reasons  # noqa: E402
from app.config import load_settings  # noqa: E402
from app.database import make_engine, make_session_factory  # noqa: E402
from app.espn.scoreboard import parse_scoreboard  # noqa: E402
from app.models import Game  # noqa: E402
from app.sample import DAY_ZERO, DEMO_DIR, FORECASTS_PATH  # noqa: E402


def main() -> None:
    sample = {
        game.espn_id: game
        for path in DEMO_DIR.glob("day*.json")
        for game in parse_scoreboard(json.loads(path.read_text()))
    }
    season = next(iter(sample.values())).season
    engine = make_engine(load_settings().database_path)
    result = {}
    with make_session_factory(engine)() as db:
        games = list(
            db.scalars(select(Game).where(Game.season == season).order_by(Game.tipoff_at, Game.id))
        )
        db.expunge_all()  # what follows must not change the database
    for game in games:
        if game.date >= DAY_ZERO and game.status in ("live", "final"):
            game.status, game.home_score, game.away_score, game.winner = "scheduled", *[None] * 3
    chosen = [game for game in games if game.id in sample]
    if len(chosen) != len(sample):
        raise SystemExit("Some sample games are not in this database. Import the season first.")
    for day in sorted({game.date for game in chosen}):
        todays = [game for game in chosen if game.date == day]
        forecasts = calculate([game for game in games if game.date < day], todays)
        for game, forecast in zip(todays, forecasts, strict=True):
            result[game.id] = {
                "home_win_probability": forecast.home_win_probability,
                "reasons": reasons(forecast, game.home.name, game.away.name),
            }
    lines = ",\n".join(f"{json.dumps(id_)}:{json.dumps(value)}" for id_, value in result.items())
    FORECASTS_PATH.write_text(f"{{\n{lines}\n}}\n")
    print(f"{FORECASTS_PATH}: {len(result)} forecasts")


if __name__ == "__main__":
    main()
