"""The import command.

uv run python -m app.espn 2026-12-25        # the games of one day (US Eastern)
uv run python -m app.espn 2026-10 2026-11   # the games of whole months
uv run python -m app.espn teams             # injuries, averages and all 30 rosters
"""

import argparse
import re
import sys
import time
from collections.abc import Callable
from datetime import date
from functools import partial
from pathlib import Path

from sqlalchemy.orm import Session

from app.clock import Clock, SystemClock
from app.config import load_settings
from app.database import (
    DatabaseInUse,
    create_tables,
    make_engine,
    make_session_factory,
    use_database,
)
from app.espn.client import EspnClient, EspnError
from app.espn.scoreboard import import_games, import_month
from app.espn.teams import import_averages, import_injuries, import_roster
from app.nba import TEAMS

PAUSE_SECONDS = 1  # between requests, to be polite

Job = tuple[str, Callable[[Session, EspnClient], int]]


def _what(text: str) -> str:
    """Check an argument; dates become ESPN's YYYYMMDD or YYYYMM."""
    if text == "teams":
        return text
    try:
        if re.fullmatch(r"\d{4}-\d{2}", text):
            date.fromisoformat(f"{text}-01")
        elif re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            date.fromisoformat(text)
        else:
            raise ValueError
    except ValueError:
        raise argparse.ArgumentTypeError(f"{text!r} is not YYYY-MM-DD, YYYY-MM or teams") from None
    return text.replace("-", "")


def _jobs(what: str, clock: Clock) -> list[Job]:
    now = clock.now()
    if what != "teams":
        a_month = partial(import_month, month=what, clock=clock)
        a_day = partial(import_games, dates=what, clock=clock)
        return [(f"{what}: %s games", a_month if len(what) == 6 else a_day)]
    return [
        ("injuries: %s players", partial(import_injuries, now=now)),
        ("averages: %s players", partial(import_averages, now=now)),
        *(
            (f"{name}: %s players", partial(import_roster, team_id=team_id, now=now))
            for team_id, _, name in TEAMS
        ),
    ]


def main(arguments: list[str] | None = None, client: EspnClient | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.espn", description="Import NBA games or team pages from ESPN."
    )
    parser.add_argument("what", nargs="+", type=_what, metavar="YYYY-MM[-DD]|teams")
    options = parser.parse_args(arguments)
    path = load_settings().database_path
    try:
        with use_database(path):
            return _run(options.what, path, client or EspnClient())
    except DatabaseInUse as error:
        print(error, file=sys.stderr)
        return 1


def _run(whats: list[str], path: Path, client: EspnClient) -> int:
    engine = make_engine(path)
    create_tables(engine)
    failed = False
    jobs = [job for what in whats for job in _jobs(what, SystemClock())]
    with make_session_factory(engine)() as db:
        for number, (text, job) in enumerate(jobs):
            if number:
                time.sleep(PAUSE_SECONDS)
            try:
                print("Saved", text % job(db, client))
            except EspnError as error:
                print(error, file=sys.stderr)
                failed = True
    engine.dispose()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
