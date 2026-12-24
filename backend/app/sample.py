"""Sample data: real games, moved to the days around today, so the app works offline.

    uv run python -m app.sample          # or start the app with SAMPLE_DATA=true

The files in data/sample/demo/ are trimmed ESPN answers, named after the day they are moved to:
`day-1.json` becomes yesterday, `day+0.json` today, `day+1.json` tomorrow. Loading again on
another day moves the same games again and keeps the picks.
"""

import json
import logging
import os
import sys
from dataclasses import replace
from datetime import date, datetime, timedelta
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.clock import EASTERN, Clock, SystemClock, eastern_date
from app.config import DATA_DIR, load_settings
from app.database import create_tables, make_engine, make_session_factory
from app.espn import SAMPLE_KEY, GameData, holds_sample_data, parse_scoreboard, save_games
from app.models import Game, Meta

logger = logging.getLogger(__name__)

DEMO_DIR = DATA_DIR / "sample" / "demo"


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


def load_sample(db: Session, clock: Clock) -> int:
    if not holds_sample_data(db):
        if db.scalar(select(Game.id).limit(1)):
            raise SampleError("This database has real games. Use another DATABASE_PATH.")
        db.add(Meta(key=SAMPLE_KEY, value="true"))
    saved = save_games(db, read_demo(eastern_date(clock.now())))
    db.commit()
    logger.info("Loaded %s sample games", saved)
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
