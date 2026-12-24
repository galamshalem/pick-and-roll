"""Makes the bot's forecasts for real games. The rules are in docs/spiral.md, step 2.3.

A forecast is made on the game's own US Eastern date, once every game of earlier dates is finished,
postponed or cancelled, or one hour before tip-off if one still isn't. It is saved before tip-off,
once, and never changed or added later.

To see why a game of today has no forecast:

    uv run python -m app.bot.forecaster
"""

import sys
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

from sqlalchemy import JSON, Float, insert, literal, select
from sqlalchemy.orm import Session

from app.bot.history import HISTORY_DIR, HistoryError, read_season
from app.bot.model import Forecast, forecast_games
from app.bot.model import Game as ModelGame
from app.bot.reasons import reasons
from app.bot.settings import FINAL_SETTINGS, WARM_UP_SEASON
from app.clock import EASTERN, Clock, SystemClock, eastern_date
from app.config import load_settings
from app.database import UtcDateTime, create_tables, make_engine, make_session_factory
from app.espn.saving import holds_sample_data
from app.espn.scoreboard import month_name
from app.models import Forecast as SavedForecast
from app.models import Game, ImportRun
from app.nba import season_months, season_of

LAST_CALL = timedelta(hours=1)  # before tip-off, stop waiting for earlier games
UNFINISHED = ("scheduled", "live")


class NoForecasts(Exception):
    """Why the bot can't make any forecast now."""


# Whether we know this season's results


def is_complete_until(month: str, imported_at: datetime, day: date) -> bool:
    """Whether an import of a month (YYYYMM) can know every game before `day`."""
    year, number = int(month[:4]), int(month[4:])
    next_month = date(year + number // 12, number % 12 + 1, 1)
    return eastern_date(imported_at) >= min(day, next_month)


def _check_season(db: Session, day: date) -> None:
    done = {run.name: run.succeeded_at for run in db.scalars(select(ImportRun))}
    missing = [
        f"{month[:4]}-{month[4:]}"
        for month in season_months(day)
        if (last := done.get(month_name(month))) is None or not is_complete_until(month, last, day)
    ]
    if missing:
        raise NoForecasts(
            f"this season's games are not complete; still to import: {', '.join(missing)}"
        )


# Calculating


def _with_result(game: Game) -> ModelGame:
    """A game for the model. Without a result yet, it only counts for rest."""
    result = _without_result(game)
    if game.status != "final":
        return result
    scores = (game.home_score, game.away_score)
    if None in scores or (scores[0] > scores[1]) != (game.winner == "home"):
        raise NoForecasts(f"the score and winner of game {game.id} disagree")
    return ModelGame(**{**vars(result), "home_score": scores[0], "away_score": scores[1]})


def _without_result(game: Game) -> ModelGame:
    return ModelGame(
        season=game.season,
        date=game.date,
        home=game.home_team_id,
        away=game.away_team_id,
        neutral_site=game.neutral_site,
        counts=game.counts_for_record,
    )


def calculate(
    earlier: Sequence[Game], todays: Sequence[Game], folder: Path = HISTORY_DIR
) -> list[Forecast]:
    """Forecasts for games of one date, by the same code that was tested.

    `earlier` are the season's games of earlier dates. The seasons before come from data/history/.
    """
    season = todays[0].season
    try:
        games = [g for past in range(WARM_UP_SEASON, season) for g in read_season(past, folder)]
    except HistoryError as error:
        raise NoForecasts(str(error)) from error
    played = [game for game in earlier if game.status in ("final", *UNFINISHED)]
    games += [_with_result(game) for game in sorted(played, key=lambda game: game.date)]
    games += [_without_result(game) for game in todays]
    return forecast_games(games, FINAL_SETTINGS)[-len(todays) :]


# Deciding when


@dataclass(frozen=True)
class Plan:
    earlier: list[Game]
    ready: list[Game]
    waiting: list[Game]
    unfinished: list[Game]  # the earlier games that `waiting` waits for


def make_plan(db: Session, now: datetime) -> Plan:
    """Which of today's games get a forecast now."""
    day = eastern_date(now)
    season = season_of(day)
    # A quick question first: most of the time there is nothing to do.
    open_games = (
        Game.season == season,
        Game.date == day,
        Game.status == "scheduled",
        Game.tipoff_at > now,
        ~select(SavedForecast.game_id).where(SavedForecast.game_id == Game.id).exists(),
    )
    if db.scalar(select(Game.id).where(*open_games).limit(1)) is None:
        return Plan([], [], [], [])
    _check_season(db, day)
    # One query, so that all of this comes from the same moment.
    games = list(
        db.scalars(
            select(Game)
            .where(Game.season == season, Game.date <= day)
            .order_by(Game.date, Game.tipoff_at, Game.id)
        )
    )
    earlier = [game for game in games if game.date < day]
    todays = [
        game
        for game in games
        if game.date == day
        and game.status == "scheduled"
        and game.tipoff_at > now
        and game.forecast is None
    ]
    unfinished = [game for game in earlier if game.status in UNFINISHED]
    ready = [game for game in todays if not unfinished or game.tipoff_at - now <= LAST_CALL]
    waiting = [game for game in todays if game not in ready]
    return Plan(earlier, ready, waiting, unfinished)


def _save(db: Session, clock: Clock, games: Sequence[Game], forecasts: Sequence[Forecast]) -> int:
    """Save forecasts for games that still haven't started and still have none."""
    db.rollback()
    # Take the write lock before looking at the clock, so no wait comes after that look.
    db.connection().exec_driver_sql("BEGIN IMMEDIATE")
    now = clock.now()
    saved = 0
    for game, forecast in zip(games, forecasts, strict=True):
        text = reasons(forecast, game.home.name, game.away.name)
        still_open = select(
            Game.id,
            literal(forecast.home_win_probability, Float),
            literal(text, JSON),
            literal(now, UtcDateTime),
        ).where(
            Game.id == game.id,
            Game.status == "scheduled",
            Game.date == eastern_date(now),
            Game.tipoff_at > now,
            ~select(SavedForecast.game_id).where(SavedForecast.game_id == game.id).exists(),
        )
        columns = ["game_id", "home_win_probability", "reasons", "created_at"]
        saved += db.execute(insert(SavedForecast).from_select(columns, still_open)).rowcount
    db.commit()
    return saved


def make_forecasts(db: Session, clock: Clock, folder: Path = HISTORY_DIR) -> int:
    """Make every forecast that is allowed now. Returns how many were saved.

    Raises NoForecasts if there are games to forecast, but the bot doesn't know enough.
    """
    plan = make_plan(db, clock.now())
    if not plan.ready:
        return 0
    return _save(db, clock, plan.ready, calculate(plan.earlier, plan.ready, folder))


# The command that explains


def explain(db: Session, now: datetime, folder: Path = HISTORY_DIR) -> list[str]:
    """One line for each of today's games. Changes nothing."""
    day = eastern_date(now)
    problem = None
    plan = Plan([], [], [], [])
    try:
        plan = make_plan(db, now)
        if plan.ready:
            calculate(plan.earlier, plan.ready, folder)
    except NoForecasts as error:
        problem = f"no forecast: {error}"
    waiting = {game.id for game in plan.waiting}

    def state(game: Game) -> str:
        if game.forecast is not None:
            made_at = game.forecast.created_at.astimezone(EASTERN)
            return f"forecast made at {made_at:%Y-%m-%d %H:%M} New York time"
        if game.status in ("postponed", "cancelled"):
            return f"no forecast: the game is {game.status}"
        if game.status != "scheduled" or now >= game.tipoff_at:
            return "no forecast: none was made before tip-off, and none is added later"
        if problem:
            return problem
        if game.id in waiting:
            return (
                f"waiting for {len(plan.unfinished)} unfinished earlier games, "
                "until one hour before tip-off"
            )
        return "ready: the running app makes it within a minute"

    games = db.scalars(select(Game).where(Game.date == day).order_by(Game.tipoff_at, Game.id))
    lines = [f"{game.away.name} at {game.home.name}: {state(game)}" for game in games]
    return lines or [f"No games on {day}. Forecasts are made on game day."]


def main() -> int:
    settings = load_settings()
    engine = make_engine(settings.database_path)
    create_tables(engine)
    with make_session_factory(engine)() as db:
        print(f"Database: {settings.database_path}")
        if holds_sample_data(db):
            print("This is sample data: its forecasts are loaded with it, and none are made.")
        else:
            print("\n".join(explain(db, SystemClock().now())))
    engine.dispose()
    return 0


if __name__ == "__main__":
    sys.exit(main())
