"""Sample data: real games and team pages, moved to the days around today, so the app works offline.

    uv run python -m app.sample          # or start the app with SAMPLE_DATA=true

The files in data/sample/demo/ are trimmed ESPN answers, named after the day they are moved to:
`day-1.json` becomes yesterday, `day+0.json` today, `day+1.json` tomorrow. Loading again on
another day moves the same games again and keeps the picks.

    uv run python -m app.sample start  GAME_ID AWAY_SCORE HOME_SCORE
    uv run python -m app.sample finish GAME_ID AWAY_SCORE HOME_SCORE

These start or end one sample game, also while the app is running. They are commands and not API
routes, so nobody can end a game over the network, and they refuse a database without the sample
mark.

The files in data/sample/teams/ hold every roster, the season averages and the injury list of
Dec 24, 2026. Injury dates move as many days as the games of Christmas Day, which become today's.

The files in data/sample/players/ hold the careers of a few players. Every other player page has
none, because the sample never contacts ESPN. Three players there are on no roster (FORMER).

data/sample/forecasts.json holds the bot's forecasts for all the sample games. They were calculated
from the real games on their real dates (scripts/make_sample_forecasts.py), so a team can look as if
it played yesterday in the sample when it really had a day off.

data/sample/details.json holds how the finished sample games went: our own short results, worked out
from ESPN's summaries by scripts/make_sample_details.py. They don't say who played, so the sample
makes that up from the averages and the injury list, only to show how many games someone has missed.
"""

import argparse
import json
import logging
import os
import re
import sqlite3
import sys
from collections.abc import Sequence
from contextlib import closing
from dataclasses import replace
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.careers import save_career
from app.clock import EASTERN, Clock, SystemClock, eastern_date
from app.config import DATA_DIR, load_settings
from app.database import (
    DatabaseInUse,
    create_tables,
    make_engine,
    make_session_factory,
    use_database,
)
from app.espn.players import parse_career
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
from app.models import (
    Forecast,
    FormerPlayer,
    Game,
    GameDetails,
    Injury,
    Meta,
    RosterPlayer,
    SeasonAverages,
)
from app.reveal import is_revealed

logger = logging.getLogger(__name__)

DEMO_DIR = DATA_DIR / "sample" / "demo"
TEAMS_DIR = DATA_DIR / "sample" / "teams"
PLAYERS_DIR = DATA_DIR / "sample" / "players"
FORECASTS_PATH = DATA_DIR / "sample" / "forecasts.json"
DETAILS_PATH = DATA_DIR / "sample" / "details.json"
DAY_ZERO = date(2026, 12, 25)  # the real date of the games in day+0.json


# Without a team on Dec 30, 2026: id, name, jersey, position, status.
FORMER = (
    ("3468", "Russell Westbrook", "18", "G", "no_team"),
    ("2779", "Chris Paul", "3", "G", "no_team"),
    ("3012", "Kyle Lowry", "7", "G", "retired"),
)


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
    for id_, name, jersey, position, status in FORMER:
        db.merge(
            FormerPlayer(
                id=id_,
                name=name,
                jersey=jersey,
                position=position,
                status=status,
                left_at=None,
                checked_at=now,
            )
        )


def _load_careers(db: Session, now: datetime) -> None:
    for path in PLAYERS_DIR.glob("*.json"):
        raw = json.loads(path.read_text())
        answers = (raw["athlete"], raw["bio"], raw["stats"], raw["playoffs"])
        save_career(db, path.stem, parse_career(path.stem, *answers), now)


def _load_forecasts(db: Session) -> None:
    """Add the forecasts that are not there yet. Existing ones are never changed."""
    saved = set(db.scalars(select(Forecast.game_id)))
    for game_id, forecast in json.loads(FORECASTS_PATH.read_text()).items():
        if game_id not in saved:
            tipoff_at = db.get_one(Game, game_id).tipoff_at
            db.add(Forecast(game_id=game_id, created_at=tipoff_at - timedelta(hours=1), **forecast))


def _made_up_players(db: Session) -> dict[str, dict[str, dict[str, str]]]:
    """Who played in each finished game, by the game's id: everyone who has played this season, but
    those who are out only in their team's first game here."""
    rows = db.execute(
        select(RosterPlayer, Injury)
        .join(SeasonAverages, SeasonAverages.player_id == RosterPlayer.id)
        .outerjoin(Injury, Injury.player_id == RosterPlayer.id)
        .order_by(RosterPlayer.id)
    ).all()
    found: dict[str, dict[str, dict[str, str]]] = {}
    begun: set[str] = set()
    for game in db.scalars(select(Game).where(Game.status == "final").order_by(Game.tipoff_at)):
        teams = {game.home_team_id: "home", game.away_team_id: "away"}
        found[game.id] = {
            player.id: {"name": player.name, "side": teams[player.team_id]}
            for player, injury in rows
            if player.team_id in teams
            and (injury is None or injury.status != "out" or player.team_id not in begun)
        }
        begun |= teams.keys()
    return found


def _load_details(db: Session, now: datetime) -> None:
    players = _made_up_players(db)
    for game_id, details in json.loads(DETAILS_PATH.read_text()).items():
        periods = details["periods"]
        db.merge(
            GameDetails(
                game_id=game_id,
                read_at=now,
                has_report=True,
                home_score=sum(period["home"] for period in periods),
                away_score=sum(period["away"] for period in periods),
                players=players.get(game_id, {}),
                benched=[],
                **details,
            )
        )


def load_sample(db: Session, clock: Clock) -> int:
    if not holds_sample_data(db):
        if db.scalar(select(Game.id).limit(1)):
            raise SampleError("This database has real games. Use another DATABASE_PATH.")
        db.add(Meta(key=SAMPLE_KEY, value="true"))
    saved = save_games(db, read_demo(eastern_date(clock.now())), clock)
    # The sample starts over each time it is loaded, so its games can be picked again.
    for game in db.scalars(select(Game)):
        game.revealed = False
        game.revealed = is_revealed(game, clock.now())
    _load_forecasts(db)
    _load_teams(db, clock.now())
    _load_details(db, clock.now())
    _load_careers(db, clock.now())
    db.commit()
    logger.info("Loaded %s sample games, their forecasts and the team pages", saved)
    return saved


def _require_sample(path: Path) -> None:
    """Refuse any other database. Opened read-only: a wrong path is never created or changed."""
    try:
        with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)) as connection:
            query = "SELECT 1 FROM meta WHERE key = ?"
            marked = connection.execute(query, (SAMPLE_KEY,)).fetchone()
    except sqlite3.Error:  # missing, empty, or not a database
        marked = None
    if not marked:
        raise SampleError(f"{path} is not a sample database, so nothing was changed.")


def change_game(path: Path, action: str, game_id: str, away_score: int, home_score: int) -> str:
    """Start or finish one sample game, and say what it is now."""
    if action == "finish" and away_score == home_score:
        raise SampleError("A game can't end in a tie, so nothing was changed.")
    _require_sample(path)
    engine = make_engine(path)
    try:
        with use_database(path), make_session_factory(engine)() as db:
            # Take the write lock before reading, so the game can't change in between.
            db.connection().exec_driver_sql("BEGIN IMMEDIATE")
            game = db.get(Game, game_id)
            if game is None:
                raise SampleError(f"There is no game {game_id}, so nothing was changed.")
            if game.status not in ("scheduled", "live"):
                raise SampleError(f"Game {game_id} is {game.status}, so nothing was changed.")
            game.revealed = True
            game.away_score, game.home_score = away_score, home_score
            if action == "finish":
                game.status = "final"
                game.winner = "home" if home_score > away_score else "away"
            else:
                game.status = "live"
            db.commit()
            return (
                f"Game {game_id} is {game.status}: "
                f"{game.away.name} {away_score}, {game.home.name} {home_score}"
            )
    except OperationalError as error:
        raise SampleError(f"The database can't be changed now: {error.orig}") from error
    finally:
        engine.dispose()


def _score(text: str) -> int:
    if not re.fullmatch("[0-9]{1,3}", text):
        raise argparse.ArgumentTypeError(f"{text!r} is not a score from 0 to 999")
    return int(text)


def _parse(arguments: Sequence[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m app.sample",
        description="Load the sample data, or start or finish one sample game.",
    )
    actions = parser.add_subparsers(dest="action", metavar="start|finish")
    for name, text in (("start", "make a game live"), ("finish", "end a game")):
        action = actions.add_parser(name, help=text, description=text.capitalize())
        action.add_argument("game_id", metavar="GAME_ID")
        action.add_argument("away_score", metavar="AWAY_SCORE", type=_score)
        action.add_argument("home_score", metavar="HOME_SCORE", type=_score)
    return parser.parse_args(arguments)


def _load(path: Path) -> str:
    engine = make_engine(path)
    try:
        create_tables(engine)
        with make_session_factory(engine)() as db:
            return f"Loaded {load_sample(db, SystemClock())} games into {path}"
    finally:
        engine.dispose()


def main(arguments: Sequence[str] = ()) -> int:
    options = _parse(arguments)
    path = load_settings({**os.environ, "SAMPLE_DATA": "true"}).database_path
    try:
        if options.action is None:
            with use_database(path):
                print(_load(path))
        else:
            scores = options.away_score, options.home_score
            print(change_game(path, options.action, options.game_id, *scores))
    except (DatabaseInUse, SampleError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
