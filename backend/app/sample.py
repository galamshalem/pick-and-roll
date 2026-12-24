"""Sample data: real games and team pages, moved to the days around today, so the app works offline.

    uv run python -m app.sample          # or start the app with SAMPLE_DATA=true

The files in data/sample/demo/ are trimmed ESPN answers, named after the day they are moved to:
`day-1.json` becomes yesterday, `day+0.json` today, `day+1.json` tomorrow. Loading again on
another day moves the same games again and keeps the picks.

The files in data/sample/teams/ hold every roster, the season averages and the injury list of
Dec 24, 2026. Injury dates move as many days as the games of Christmas Day, which become today's.

data/sample/forecasts.json holds the bot's forecasts for all the sample games. They were calculated
from the real games on their real dates (scripts/make_sample_forecasts.py), so a team can look as if
it played yesterday in the sample when it really had a day off.
"""

import json
import logging
import os
import sys
from dataclasses import replace
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import EASTERN, Clock, SystemClock, eastern_date
from app.config import DATA_DIR, load_settings
from app.database import create_tables, make_engine, make_session_factory
from app.espn.saving import SAMPLE_KEY, holds_sample_data
from app.espn.scoreboard import GameData, parse_scoreboard, save_games
from app.espn.teams import (
    parse_averages,
    parse_injuries,
    parse_roster,
    save_averages,
    save_injuries,
    save_roster,
)
from app.models import Forecast, Game, Meta

logger = logging.getLogger(__name__)

DEMO_DIR = DATA_DIR / "sample" / "demo"
TEAMS_DIR = DATA_DIR / "sample" / "teams"
FORECASTS_PATH = DATA_DIR / "sample" / "forecasts.json"
DAY_ZERO = date(2026, 12, 25)  # the real date of the games in day+0.json


class SampleError(Exception):
    pass


def _move(tipoff_at: datetime, day: date) -> datetime:
    """The same time on the clock in New York, on another day."""
    local = tipoff_at.astimezone(EASTERN)
    return datetime.combine(day, local.time(), EASTERN)


def read_demo(today: date, folder: Path = DEMO_DIR) -> list[GameData]:
    games = []
    for path in sorted(folder.glob("day*.json")):
        day = today + timedelta(days=int(path.stem.removeprefix("day")))
        for game in parse_scoreboard(json.loads(path.read_text())):
            games.append(replace(game, tipoff_at=_move(game.tipoff_at, day)))
    if not games:
        raise SampleError(f"No sample games in {folder}")
    return games


def _load_teams(db: Session, now: datetime) -> None:
    def read(name: str) -> Any:
        return json.loads((TEAMS_DIR / f"{name}.json").read_text())

    for team_id, payload in read("rosters").items():
        save_roster(db, team_id, parse_roster(payload, team_id), now)
    averages = read("averages")
    season = averages["requestedSeason"]["year"]
    save_averages(db, season, parse_averages(averages, season), now)
    shift = eastern_date(now) - DAY_ZERO
    injuries = []
    for injury in parse_injuries(read("injuries")):
        updated_at, expected_return = injury.updated_at, injury.expected_return
        if updated_at is not None:
            updated_at = _move(updated_at, eastern_date(updated_at) + shift)
        if expected_return is not None:
            expected_return += shift
        injuries.append(replace(injury, updated_at=updated_at, expected_return=expected_return))
    save_injuries(db, injuries, now)


def _load_forecasts(db: Session) -> None:
    """Add the forecasts that are not there yet. Existing ones are never changed."""
    saved = set(db.scalars(select(Forecast.game_id)))
    for game_id, forecast in json.loads(FORECASTS_PATH.read_text()).items():
        if game_id not in saved:
            tipoff_at = db.get_one(Game, game_id).tipoff_at
            db.add(Forecast(game_id=game_id, created_at=tipoff_at - timedelta(hours=1), **forecast))


def load_sample(db: Session, clock: Clock) -> int:
    if not holds_sample_data(db):
        if db.scalar(select(Game.id).limit(1)):
            raise SampleError("This database has real games. Use another DATABASE_PATH.")
        db.add(Meta(key=SAMPLE_KEY, value="true"))
    saved = save_games(db, read_demo(eastern_date(clock.now())))
    _load_forecasts(db)
    _load_teams(db, clock.now())
    db.commit()
    logger.info("Loaded %s sample games, their forecasts and the team pages", saved)
    return saved


def main() -> int:
    settings = load_settings({**os.environ, "SAMPLE_DATA": "true"})
    engine = make_engine(settings.database_path)
    create_tables(engine)
    try:
        with make_session_factory(engine)() as db:
            print(f"Loaded {load_sample(db, SystemClock())} games into {settings.database_path}")
    except SampleError as error:
        print(error, file=sys.stderr)
        return 1
    finally:
        engine.dispose()
    return 0


if __name__ == "__main__":
    sys.exit(main())
